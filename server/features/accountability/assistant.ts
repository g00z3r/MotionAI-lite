// Developer C. Server-side context-aware academic coach & conversational command processor.
// Reuses the exact 11 VoiceOS MCP tool handlers (createTools) plus submitCheckIn over shared ApplicationServices.
// Uses LLM tool calling with conversation history when OPENAI_API_KEY or GEMINI_API_KEY is set server-side,
// with a deterministic multi-turn evening check-in & intent fallback when running without an LLM key.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext, StudyReport } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { buildMorningBriefing } from './services';
import { addDays, createTools, describeProposal, localTimestamp, parseDays, parseTime, resolveAssessment, resolveCourse, resolveDate, ToolError, type ScheduleSummary, type ToolDefinition } from './voiceos/tools';

export const voiceCommandInput = z.union([
  z.object({ text: z.string().trim().min(1).max(2000), sessionId: z.string().min(1).max(100).optional(), conversationId: z.string().min(1).max(100).optional(), semesterId: z.string().min(1).max(100).optional() }),
  z.object({ confirm: z.object({ tool: z.string().min(1).max(100), args: z.record(z.string(), z.unknown()) }), sessionId: z.string().min(1).max(100).optional(), conversationId: z.string().min(1).max(100).optional(), semesterId: z.string().min(1).max(100).optional() })
]);
export type VoiceCommandInput = z.infer<typeof voiceCommandInput>;

export interface PendingVoiceAction {
  tool: string;
  title: string;
  summary: string;
  args: Record<string, unknown>;
}

export type AssistantCard =
  | {
      kind: 'briefing';
      greeting: string;
      plannedMinutes: number;
      sessionCount: number;
      focus: Array<{ course: string; color: string; title: string; time: string; durationMinutes: number }>;
      watchOut?: { course: string; color: string; detail: string };
      deadlines: Array<{ course: string; title: string; dueDate: string; weightPercent: number }>;
    }
  | {
      kind: 'proposal';
      headline: string;
      severity: 'minor' | 'major';
      status: 'pending' | 'applied';
      unscheduledMinutes: number;
      changes: Array<{ course: string; session: string; from: string; to: string }>;
    };

export interface AssistantResponse {
  status: 'done' | 'needs_confirmation';
  mode: 'openai' | 'gemini' | 'local';
  reply: string;
  tool?: string;
  mutated: boolean;
  pendingAction?: PendingVoiceAction;
  schedule?: ScheduleSummary;
  card?: AssistantCard;
  data?: Record<string, unknown>;
}

interface ManifestTool { name: string; title?: string; description: string; inputSchema: Record<string, unknown> }
const dir = dirname(fileURLToPath(import.meta.url));
const manifestTools: ManifestTool[] = JSON.parse(readFileSync(join(dir, 'voiceos/voiceos.integration.json'), 'utf8')).tools;

const submitCheckInToolSchema: ManifestTool = {
  name: 'submit_check_in',
  title: 'Save evening check-in',
  description: 'Atomically save an evening check-in (completed/missed study session reports, updated course confidence 1-5, and notes) and trigger adaptive rescheduling. Use once you have gathered the student\'s updates for today.',
  inputSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Check-in date YYYY-MM-DD (must equal today).' },
      confidence: { type: 'object', description: 'Map of course ID to integer confidence 1-5.' },
      note: { type: 'string', description: 'Brief summary note of the check-in.' },
      reports: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            sessionId: { type: 'string' },
            actualMinutes: { type: 'integer', minimum: 0 },
            status: { type: 'string', enum: ['completed', 'missed'] },
            confidence: { type: 'integer', minimum: 1, maximum: 5 }
          },
          required: ['sessionId', 'actualMinutes', 'status']
        }
      }
    },
    required: ['date', 'confidence', 'note', 'reports']
  }
};
const llmTools: ManifestTool[] = [...manifestTools, submitCheckInToolSchema];

// ---------- Per-session conversation memory ----------
interface CheckInQueueItem { sessionId: string; courseId: string; courseName: string; title: string; plannedMinutes: number }
interface ExtraAction { tool: 'add_commitment' | 'set_availability'; args: Record<string, unknown>; summary: string }
interface CheckInDraft {
  date: string;
  queue: CheckInQueueItem[];
  index: number;
  stage: 'sessions' | 'wrapup';
  reports: StudyReport[];
  confidence: Record<string, number>;
  notes: string[];
  extraActions: ExtraAction[];
}
interface PersonalTimeDraft {
  title: string;
  date: string;
  postponeDay?: boolean;
  reasonHint?: string;
}
interface SessionState {
  semesterId: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  checkIn?: CheckInDraft;
  personalTime?: PersonalTimeDraft;
  awaitingFinishMinutes?: boolean;
  awaitingBehindCourse?: boolean;
  lastCommitmentId?: string;
  hasPendingConfirm?: boolean;
}
const sessions = new Map<string, SessionState>();

function getSession(sessionId: string | undefined, semesterId: string): SessionState {
  const key = sessionId || 'default';
  const existing = sessions.get(key);
  if (existing && existing.semesterId === semesterId) return existing;
  const fresh: SessionState = { semesterId, messages: [] };
  sessions.set(key, fresh);
  return fresh;
}
function recordTurn(session: SessionState, role: 'user' | 'assistant', content: string) {
  session.messages.push({ role, content });
  if (session.messages.length > 20) session.messages.splice(0, session.messages.length - 20);
}
export function clearVoiceSession(sessionId = 'default') { sessions.delete(sessionId); }

// ---------- Reply formatting ----------
function formatReadReply(toolName: string, data: Record<string, unknown>): string {
  if (typeof data.message === 'string' && data.message) return data.message;
  if (toolName === 'planner_overview') {
    const today = String(data.today ?? '');
    const weekday = String(data.weekday ?? '');
    const courses = (data.courses as Array<{ name: string; code: string; currentGrade: number; targetGrade: number; confidence: number }>) ?? [];
    const todaySessions = (data.todaySessions as Array<{ course: string; title: string; durationMinutes: number; status: string }>) ?? [];
    const upcoming = ((data.assessments as Array<{ course: string; title: string; dueDate: string; upcoming: boolean }>) ?? []).filter(a => a.upcoming).slice(0, 3);
    const pending = ((data.pendingApprovals as Array<{ needsApproval: boolean }>) ?? []).filter(p => p.needsApproval);
    const courseLine = courses.length
      ? courses.map(c => `${c.name} (${c.currentGrade}% / target ${c.targetGrade}%, confidence ${c.confidence}/5)`).join('; ')
      : 'No courses added yet.';
    const plannedMin = todaySessions.filter(s => s.status === 'planned').reduce((n, s) => n + s.durationMinutes, 0);
    const nextLine = upcoming.length ? ` Next deadlines: ${upcoming.map(a => `${a.course} ${a.title} on ${a.dueDate}`).join(', ')}.` : '';
    const approvalLine = pending.length ? ` You have ${pending.length} pending schedule ${pending.length === 1 ? 'change' : 'changes'} awaiting approval.` : '';
    return `Today is ${weekday} ${today}. You have ${plannedMin} minutes planned today across ${courses.length} courses: ${courseLine}.${nextLine}${approvalLine}`;
  }
  if (toolName === 'get_schedule') {
    const start = String(data.start ?? '');
    const end = String(data.end ?? '');
    const sessionsList = (data.sessions as Array<{ course: string; title: string; when: string; durationMinutes: number; status: string }>) ?? [];
    const deadlines = (data.deadlines as Array<{ course: string; title: string; dueDate: string }>) ?? [];
    const commitments = (data.commitments as Array<{ title: string; start: string; end: string }>) ?? [];
    const rangeLabel = start === end ? `on ${start}` : `from ${start} to ${end}`;
    const parts: string[] = [];
    if (sessionsList.length) parts.push(`Study sessions: ${sessionsList.map(s => `${s.course} "${s.title}" (${s.when}, ${s.durationMinutes} min, ${s.status})`).join('; ')}.`);
    if (commitments.length) parts.push(`Commitments: ${commitments.map(c => `${c.title} (${c.start.slice(0, 16).replace('T', ' ')}–${c.end.slice(11, 16)})`).join('; ')}.`);
    if (deadlines.length) parts.push(`Deadlines: ${deadlines.map(d => `${d.course} ${d.title} due ${d.dueDate}`).join('; ')}.`);
    return parts.length ? `Schedule ${rangeLabel}: ${parts.join(' ')}` : `Nothing is scheduled ${rangeLabel}.`;
  }
  if (toolName === 'get_daily_briefing') {
    const b = data.briefing as { text?: string } | undefined;
    return b?.text || 'Daily briefing loaded.';
  }
  if (toolName === 'get_progress') {
    const p = data.progress as { completedMinutes: number; plannedMinutes: number; completedSessions: number; averageGrade: number } | undefined;
    return p ? `You have logged ${p.completedMinutes} minutes across ${p.completedSessions} completed sessions, with ${p.plannedMinutes} planned minutes remaining and a ${p.averageGrade}% average grade.` : 'Progress loaded.';
  }
  return 'Done.';
}

function summarizeCheckIn(ctx: StudentContext, args: { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] }): string {
  const courseName = (id: string) => ctx.courses.find(c => c.id === id)?.name ?? id;
  const parts: string[] = [];
  const reports = args.reports ?? [];
  if (reports.length) {
    const lines = reports.map(r => {
      const s = ctx.sessions.find(x => x.id === r.sessionId);
      const name = s ? courseName(s.courseId) : r.sessionId;
      return r.status === 'missed' ? `${name}: missed` : `${name}: ${r.actualMinutes} min completed`;
    });
    parts.push(`Study logs — ${lines.join('; ')}`);
  }
  const confEntries = Object.entries(args.confidence ?? {});
  if (confEntries.length) {
    parts.push(`Confidence — ${confEntries.map(([id, v]) => `${courseName(id)} ${v}/5`).join(', ')}`);
  }
  if (args.extraActions?.length) {
    parts.push(`Schedule updates — ${args.extraActions.map(e => e.summary).join('; ')}`);
  }
  if (args.note && !parts.length) parts.push(`Note: "${args.note}"`);
  return `Here is what I will save for your evening check-in: ${parts.join('. ')}. Confirm to save and re-plan your schedule?`;
}

function summarizePendingAction(ctx: StudentContext, toolName: string, title: string, args: Record<string, unknown>): string {
  switch (toolName) {
    case 'submit_check_in':
      return summarizeCheckIn(ctx, args as { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] });
    case 'record_grade': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const a = resolveAssessment(ctx, c, String(args.assessment ?? ''));
      return `Save ${args.gradePercent}% for ${c.name} ${a.title} and re-plan study time?`;
    }
    case 'add_commitment': {
      const d = resolveDate(ctx, args.date ? String(args.date) : undefined);
      const s = parseTime(String(args.startTime ?? ''));
      const detail = args.endTime ? `${s}–${parseTime(String(args.endTime))}` : `${s} for ${args.durationMinutes} min`;
      return `Add commitment "${String(args.title).trim()}" on ${d} (${detail}) and re-plan study time?`;
    }
    case 'remove_commitment': {
      const c = ctx.commitments.find(x => x.id === String(args.commitmentId ?? ''));
      return c
        ? `Cancel and remove "${c.title}" (${c.start.slice(0, 10)} ${c.start.slice(11, 16)}–${c.end.slice(11, 16)}) and re-plan your study schedule?`
        : 'Remove that commitment and re-plan your study schedule?';
    }
    case 'edit_commitment': {
      return `${String(args.description || 'Update commitment')} and re-plan your study schedule?`;
    }
    case 'log_study': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const status = String(args.status);
      const extra = args.confidence !== undefined ? ` (confidence ${args.confidence}/5)` : '';
      return status === 'missed'
        ? `Log today's ${c.name} study session as missed${extra} and re-plan?`
        : `Log ${args.actualMinutes ?? 'planned'} minutes of ${c.name}${extra}?`;
    }
    case 'update_goal': {
      const c = resolveCourse(ctx, String(args.course ?? ''));
      const bits = [args.targetGrade !== undefined ? `target ${args.targetGrade}%` : '', args.weeklyMinutes !== undefined ? `${args.weeklyMinutes} min/week` : ''].filter(Boolean).join(', ');
      return `Update ${c.name} goal (${bits}) and re-plan study time?`;
    }
    case 'set_availability': {
      const days = parseDays(String(args.days ?? '')).map(n => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][n - 1]).join(', ');
      const range = args.startTime && args.endTime ? ` ${parseTime(String(args.startTime))}–${parseTime(String(args.endTime))}` : '';
      return `Update availability (${String(args.action)} ${days}${range}) and re-plan study time?`;
    }
    case 'approve_schedule_change':
      return 'Apply the proposed study session changes to your Motion calendar?';
    case 'replan_schedule':
      return `Ask Motion's scheduler to propose an updated plan (${String(args.reason ?? 'requested')})?`;
    default:
      return `Run ${title}?`;
  }
}

// ---------- Optional LLM tool-calling adapters (server-side keys only) ----------
function systemPrompt(ctx: StudentContext): string {
  const courses = ctx.courses.map(c => `${c.name} (${c.code}, id=${c.id}, grade=${c.currentGrade}%/${c.targetGrade}%, conf=${c.confidence}/5)`).join('; ') || 'none';
  const todaySessions = ctx.sessions.filter(s => s.date === ctx.today).map(s => `${s.id}: ${s.courseId} "${s.title}" ${s.durationMinutes}m [${s.status}]`).join('; ') || 'none';
  const assessments = ctx.assessments.filter(a => a.dueDate >= ctx.today).slice(0, 6).map(a => `${a.courseId} ${a.title} due ${a.dueDate} (${a.weightPercent}%)`).join('; ') || 'none';
  return [
    `You are Motion's context-aware academic coach. Planner today: ${ctx.today} (semester: ${ctx.semester.label}, timezone: ${ctx.profile.timezone}).`,
    `Courses: ${courses}.`,
    `Today's sessions: ${todaySessions}.`,
    `Upcoming assessments: ${assessments}.`,
    'Guidelines:',
    '- MotionAI is a living, bidirectional adaptive planner: redistribute work when falling behind or taking a break, lighten/reallocate future study when caught up or confident, and protect personal time as commitments while keeping fixed deadlines untouched.',
    '- Data accuracy rules: never fabricate completed study sessions or logged minutes; never change subject confidence unless the student explicitly indicates a confidence change; treat intentional breaks as protected commitments (add_commitment) rather than missed sessions; distinguish intentional postponement ("move it to tomorrow") from missed adherence.',
    '- For morning briefing or priority questions, call get_daily_briefing.',
    '- For evening check-ins ("I\'m done studying for today", etc.), guide the student conversationally one short question at a time using today\'s known sessions — never ask them to repeat courses/durations already listed above. Once you have their study adherence, confidence changes, and any availability/commitment updates, call submit_check_in.',
    '- When a student wants personal time ("I want to go out with friends tonight") without a time window, ask one short follow-up for the time range, then call add_commitment so the scheduler adapts around it.',
    '- Understand short contextual follow-ups ("Yes", "Only 30 minutes", "Not really", "Move it to tomorrow") using the conversation history.',
    '- Never fabricate schedule changes, grades, or deadlines. Always use tools for planner reads and updates.'
  ].join('\n');
}

type LlmPick = { mode: 'openai' | 'gemini'; tool?: { name: string; args: Record<string, unknown> }; text?: string };

async function callOpenAI(ctx: StudentContext, history: SessionState['messages']): Promise<LlmPick | null> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'system', content: systemPrompt(ctx) }, ...history],
      tools: llmTools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
      tool_choice: 'auto'
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`OpenAI request failed (${res.status})`);
  const json = await res.json() as { choices?: Array<{ message?: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> } }> };
  const msg = json.choices?.[0]?.message;
  const call = msg?.tool_calls?.[0]?.function;
  if (call?.name) {
    return { mode: 'openai', tool: { name: call.name, args: call.arguments ? JSON.parse(call.arguments) : {} } };
  }
  return { mode: 'openai', text: msg?.content || 'How can I help with your study plan?' };
}

async function callGemini(ctx: StudentContext, history: SessionState['messages']): Promise<LlmPick | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
      contents: history.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      tools: [{ functionDeclarations: llmTools.map(t => ({ name: t.name, description: t.description, parameters: t.inputSchema })) }]
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Gemini request failed (${res.status})`);
  const json = await res.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; functionCall?: { name?: string; args?: Record<string, unknown> } }> } }> };
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const fn = parts.find(p => p.functionCall)?.functionCall;
  if (fn?.name) return { mode: 'gemini', tool: { name: fn.name, args: fn.args ?? {} } };
  const text = parts.map(p => p.text).filter(Boolean).join('\n');
  return { mode: 'gemini', text: text || 'How can I help with your study plan?' };
}

function buildBriefingCard(ctx: StudentContext): AssistantCard {
  const details = buildMorningBriefing(ctx, ctx.today);
  const firstName = ctx.profile.name.split(' ')[0] || 'there';
  const plannedToday = details.todaySessions.filter(s => s.status === 'planned');
  const colorOf = (name: string) => ctx.courses.find(c => c.name === name)?.color ?? '#7c65d3';
  const top = details.priorities[0];
  return {
    kind: 'briefing',
    greeting: `Good morning, ${firstName}!`,
    plannedMinutes: details.briefing.plannedMinutes,
    sessionCount: plannedToday.length,
    focus: plannedToday.slice(0, 5).map(s => ({
      course: s.course,
      color: colorOf(s.course),
      title: s.title,
      time: s.time,
      durationMinutes: s.durationMinutes
    })),
    ...(top ? { watchOut: { course: top.course, color: colorOf(top.course), detail: top.reason } } : {}),
    deadlines: details.upcomingAssessments.slice(0, 3)
  };
}

function buildProposalCard(schedule?: ScheduleSummary): AssistantCard | undefined {
  if (!schedule || (!schedule.changes.length && !schedule.unscheduledMinutes)) return undefined;
  return {
    kind: 'proposal',
    headline: schedule.status === 'applied' ? 'Schedule updated' : 'Proposed schedule change',
    severity: schedule.severity,
    status: schedule.status,
    unscheduledMinutes: schedule.unscheduledMinutes,
    changes: schedule.changes.slice(0, 5)
  };
}

// ---------- Natural-language parsing helpers ----------
function findMentionedCourse(ctx: StudentContext, text: string): string | undefined {
  const lower = text.toLowerCase();
  const hasWord = (token: string) => new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower);
  for (const c of ctx.courses) {
    const tokens = [c.name, c.code, c.id, ...c.name.split(/\s+/).filter(w => w.length >= 4)].map(s => s.toLowerCase());
    if (tokens.some(hasWord)) return c.name;
  }
  if (/\bcalc\b/i.test(lower)) return 'calculus';
  if (/\bpsych\b/i.test(lower)) return 'psych';
  if (/\bphys(?:ics)?\b/i.test(lower)) return 'physics';
  if (/\bcs\b|data structures/i.test(lower)) return 'cs';
  return undefined;
}

function findDateToken(text: string): string | undefined {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\btomorrow\b/i.test(text)) return 'tomorrow';
  if (/\byesterday\b/i.test(text)) return 'yesterday';
  if (/\btoday\b/i.test(text)) return 'today';
  const wd = text.match(/\b((?:this|next)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
  if (wd) return wd[0];
  return undefined;
}

function parseMinutesMention(text: string): number | undefined {
  const mins = text.match(/\b(\d+)\s*(?:minutes?|mins?|m)\b/i);
  if (mins) return Number(mins[1]);
  const hrs = text.match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i);
  if (hrs) return Math.round(Number(hrs[1]) * 60);
  if (/\bhalf an hour\b/i.test(text)) return 30;
  return undefined;
}

function parseConfidenceChange(text: string, currentConfidence: number): number | undefined {
  const explicit = text.match(/\bconfidence(?:\s+(?:is|at|of|to))?\s+([1-5])\b/i) || text.match(/\b([1-5])\s*(?:out of|\/)\s*5\b/i);
  if (explicit) return Number(explicit[1]);
  if (/\b(more confident|much better|feeling (?:great|good|confident|solid)|really confident|clicked|easier)\b/i.test(text)) {
    return Math.min(5, currentConfidence + 1);
  }
  if (/\b(less confident|struggled|struggling|hard|difficult|tough|confused|lost|overwhelmed)\b/i.test(text)) {
    return Math.max(1, currentConfidence - 1);
  }
  return undefined;
}

function normalizeSpeechTimes(text: string): string {
  const words: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12' };
  return text
    .replace(/\b([ap])\.m\.?/gi, (_, ap: string) => `${ap.toLowerCase()}m`)
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, w => words[w.toLowerCase()] ?? w);
}

interface ParsedTimeRange {
  startTime: string;
  endTime: string;
  endNextDay?: boolean;
  index: number;
  raw: string;
}

function parseClockToken(token: string, isEnd = false): { time: string; nextDay: boolean } | null {
  const clean = token.trim().toLowerCase();
  if (clean === 'midnight') return { time: '00:00', nextDay: isEnd };
  if (clean === 'noon') return { time: '12:00', nextDay: false };
  try {
    const parsed = parseTime(clean);
    return { time: parsed, nextDay: isEnd && parsed === '00:00' };
  } catch {
    return null;
  }
}

function extractAllTimeRanges(raw: string): ParsedTimeRange[] {
  const text = normalizeSpeechTimes(raw);
  const re = /(?:^|\b)(?:from|between)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\s*(?:to|and|-|–|—|until)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\b/gi;
  const out: ParsedTimeRange[] = [];
  for (const m of text.matchAll(re)) {
    let s = m[1].trim();
    let e = m[2].trim();
    const sLow = s.toLowerCase();
    const eLow = e.toLowerCase();
    const sHasExplicit = /(?:am|pm|:|noon|midnight)/i.test(sLow);
    const eHasExplicit = /(?:am|pm|:|noon|midnight)/i.test(eLow);
    const hasEveningHint = /\b(tonight|evening|afternoon|night)\b/i.test(text);
    const hasPrefix = /^\s*(?:from|between)\b/i.test(m[0]);
    if (!sHasExplicit && !eHasExplicit && !hasEveningHint && !hasPrefix) continue;

    const eMer = eLow.match(/(am|pm)$/)?.[1];
    const sMer = sLow.match(/(am|pm)$/)?.[1];
    if (!sMer && eMer && sLow !== 'noon' && sLow !== 'midnight') s = `${s} ${eMer}`;
    if (!sMer && !eMer && hasEveningHint) {
      if (sLow !== 'noon' && sLow !== 'midnight') s = `${s} pm`;
      if (eLow !== 'noon' && eLow !== 'midnight') e = `${e} pm`;
    }
    const ps = parseClockToken(s, false);
    const pe = parseClockToken(e, true);
    if (!ps || !pe) continue;
    const sMin = Number(ps.time.slice(0, 2)) * 60 + Number(ps.time.slice(3, 5));
    const eMin = Number(pe.time.slice(0, 2)) * 60 + Number(pe.time.slice(3, 5));
    const endNextDay = pe.nextDay || eMin <= sMin;
    out.push({ startTime: ps.time, endTime: pe.time, ...(endNextDay ? { endNextDay: true } : {}), index: m.index ?? 0, raw: m[0] });
  }
  return out;
}

function extractTimeRange(raw: string): { startTime: string; endTime: string; endNextDay?: boolean } | null {
  const first = extractAllTimeRanges(raw)[0];
  return first ? { startTime: first.startTime, endTime: first.endTime, ...(first.endNextDay ? { endNextDay: true } : {}) } : null;
}

function extractSingleTime(raw: string): string | null {
  const text = normalizeSpeechTimes(raw);
  const m = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|noon|midnight)\b/i);
  if (!m) return null;
  return parseClockToken(m[1], false)?.time ?? null;
}

function formatClockRange(startIso: string, endIso: string): string {
  const sDate = startIso.slice(0, 10);
  const eDate = endIso.slice(0, 10);
  const sClock = startIso.slice(11, 16);
  const eClock = eDate > sDate && endIso.slice(11, 16) === '00:00' ? '24:00' : endIso.slice(11, 16);
  return `${sDate} ${sClock}–${eClock}`;
}

function durationMinutesBetween(startIso: string, endIso: string): number {
  return Math.max(0, Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000));
}

function addMinutesToLocal(startIso: string, minutes: number, tz: string): string {
  const endMs = Date.parse(startIso) + minutes * 60000;
  const endDate = new Date(endMs);
  const endClock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(endDate);
  const endDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(endDate);
  return localTimestamp(endDay, endClock, tz);
}

function wantsDayPostponed(text: string): boolean {
  return /\b(push (?:back|down)|move|shift|clear|redistribute|allocate|postpone)\b.*\b(all|my|reviews?|tasks?|sessions?|studying|work|everything)\b/i.test(text)
    || /\b(take (?:the )?(?:today|tomorrow|\w+day) off|day off|rest day|want (?:a )?break)\b/i.test(text);
}

function extractCommitmentOrAvailability(ctx: StudentContext, text: string): ExtraAction | null {
  const lower = text.toLowerCase();
  const norm = normalizeSpeechTimes(text);
  const tr = extractTimeRange(text);
  const startAndDur = !tr ? norm.match(/\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+for\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i) : null;
  const isAvailability = /\b(available|unavailable|free to study|study hours|every day|weekdays|weekends|busy\s+(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays))\b/i.test(lower);

  if ((tr || startAndDur) && !isAvailability && /\b(have|add|schedule|shift|work|dentist|doctor|appointment|meeting|seminar|practice|game|class|event|dinner|lunch|commitment|hangout|hang out|party|celebrate|friends)\b/i.test(lower)) {
    const date = findDateToken(text) ?? 'tomorrow';
    const title = /hang ?out/i.test(lower) ? 'Hangout'
      : /party|celebrate/i.test(lower) ? 'Party'
      : /work|shift/i.test(lower) ? 'Work'
      : /dentist/i.test(lower) ? 'Dentist appointment'
      : /doctor/i.test(lower) ? 'Doctor appointment'
      : /friends/i.test(lower) ? 'Time with friends'
      : norm
          .replace(/^(?:i\s+have\s+(?:a\s+|an\s+)?|add\s+(?:a\s+|an\s+)?(?:commitment\s+(?:for\s+)?)?|schedule\s+(?:a\s+|an\s+)?)/i, '')
          .replace(/\b(?:on\s+)?(?:today|tomorrow|yesterday|(?:this|next)\s+\w+day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/gi, '')
          .replace(/\b(?:from|between)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:to|and|-|–|until)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, '')
          .replace(/\b(?:can you|could you|please).*$/i, '')
          .replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim() || 'Commitment';
    const cleanTitle = title[0].toUpperCase() + title.slice(1);
    const postponeDay = wantsDayPostponed(text);
    if (tr) {
      const args: Record<string, unknown> = { title: cleanTitle, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) };
      return { tool: 'add_commitment', args, summary: `Add "${cleanTitle}" on ${resolveDate(ctx, date)} (${tr.startTime}–${tr.endTime})${postponeDay ? ' and redistribute that day\'s study sessions' : ''}` };
    }
    if (startAndDur) {
      const unit = startAndDur[3].toLowerCase();
      const durationMinutes = unit.startsWith('h') ? Math.round(Number(startAndDur[2]) * 60) : Math.round(Number(startAndDur[2]));
      const args: Record<string, unknown> = { title: cleanTitle, date, startTime: startAndDur[1].trim(), durationMinutes, ...(postponeDay ? { postponeDay: true } : {}) };
      return { tool: 'add_commitment', args, summary: `Add "${cleanTitle}" on ${resolveDate(ctx, date)} (${parseTime(startAndDur[1].trim())} for ${durationMinutes} min)${postponeDay ? ' and redistribute that day\'s study sessions' : ''}` };
    }
  }

  if (/\b(busy|unavailable|available|free|availability)\b/i.test(lower)) {
    const daysMatch = text.match(/\b(every ?day|daily|weekdays?|weekends?|(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*(?:\s*(?:,|and)\s*)?)+)\b/i);
    if (daysMatch) {
      const action = /\b(busy|unavailable|block|remove)\b/i.test(lower) ? (tr ? 'remove' : 'clear') : /\badd\b/i.test(lower) ? 'add' : 'set';
      const args = { days: daysMatch[1], action, ...(tr ? { startTime: tr.startTime, endTime: tr.endTime } : {}) };
      return { tool: 'set_availability', args, summary: `Update availability (${action} ${daysMatch[1]})` };
    }
  }
  return null;
}

// ---------- Multi-turn Evening Check-in state machine (local fallback) ----------
function startCheckIn(ctx: StudentContext, session: SessionState): AssistantResponse {
  const planned = ctx.sessions
    .filter(s => s.date === ctx.today && s.status === 'planned')
    .sort((a, b) => (a.mode === 'timed' ? a.start : '~').localeCompare(b.mode === 'timed' ? b.start : '~'))
    .map(s => ({
      sessionId: s.id,
      courseId: s.courseId,
      courseName: ctx.courses.find(c => c.id === s.courseId)?.name ?? s.courseId,
      title: s.title,
      plannedMinutes: s.durationMinutes
    }));

  const draft: CheckInDraft = {
    date: ctx.today,
    queue: planned,
    index: 0,
    stage: planned.length ? 'sessions' : 'wrapup',
    reports: [],
    confidence: {},
    notes: [],
    extraActions: []
  };
  session.checkIn = draft;

  if (!planned.length) {
    const reply = `All of today's planned sessions (${ctx.today}) are already logged. Did you work ahead, want to update confidence in any course, or add any commitments/availability changes for tomorrow?`;
    return { status: 'done', mode: 'local', reply, mutated: false };
  }

  const list = planned.map(p => `${p.plannedMinutes} minutes of ${p.courseName}`).join(', ');
  const reply = `You had ${list} planned today. How did ${planned[0].courseName} go?`;
  return { status: 'done', mode: 'local', reply, mutated: false };
}

function buildCheckInConfirmation(ctx: StudentContext, draft: CheckInDraft): AssistantResponse {
  const args: Record<string, unknown> = {
    date: draft.date,
    confidence: draft.confidence,
    note: draft.notes.join(' | ') || `Evening check-in on ${draft.date}`,
    reports: draft.reports,
    ...(draft.extraActions.length ? { extraActions: draft.extraActions } : {})
  };
  const summary = summarizeCheckIn(ctx, args as { reports?: StudyReport[]; confidence?: Record<string, number>; note?: string; extraActions?: ExtraAction[] });
  return {
    status: 'needs_confirmation',
    mode: 'local',
    reply: summary,
    tool: 'submit_check_in',
    mutated: false,
    pendingAction: { tool: 'submit_check_in', title: 'Save evening check-in', summary, args }
  };
}

function advanceCheckIn(ctx: StudentContext, session: SessionState, text: string): AssistantResponse | null {
  const draft = session.checkIn;
  if (!draft || draft.date !== ctx.today) return null;
  const lower = text.trim().toLowerCase();

  // Allow cancelling the check-in explicitly
  if (/^(cancel|never ?mind|stop check-?in|exit)$/i.test(lower)) {
    session.checkIn = undefined;
    return { status: 'done', mode: 'local', reply: 'Okay, I cancelled the check-in without saving anything.', mutated: false };
  }

  // Allow jumping straight to summary if student wants to finish early
  if (/\b(that's all|thats all|skip the rest|wrap up|save it|summarize|finish check-?in)\b/i.test(lower)) {
    return buildCheckInConfirmation(ctx, draft);
  }

  if (draft.stage === 'sessions') {
    const current = draft.queue[draft.index];
    if (!current) {
      draft.stage = 'wrapup';
      return buildCheckInConfirmation(ctx, draft);
    }

    const course = ctx.courses.find(c => c.id === current.courseId);
    const mins = parseMinutesMention(text);
    const conf = course ? parseConfidenceChange(text, course.confidence) : undefined;
    const isPostpone = /\b(move it to tomorrow|postpone|push it to tomorrow|reschedule it)\b/i.test(lower);
    const isNegative = !isPostpone && /\b(no|nope|not really|didn't|did not|skipped|missed|couldn't|could not)\b/i.test(lower);
    const isPositive = /\b(yes|yeah|yep|yup|done|finished|completed|all of it|went well|good|great|did it)\b/i.test(lower);

    let report: StudyReport | null = null;
    if (isPostpone) {
      // Intentional postponement is distinct from missed adherence: leave session planned (not logged as missed)
      // and record the postponement request for Developer B's scheduling engine.
      draft.notes.push(`Intentional postponement: move ${current.courseName} (${current.sessionId}) to tomorrow.`);
      if (conf !== undefined) draft.confidence[current.courseId] = conf;
      draft.index++;
      if (draft.index < draft.queue.length) {
        const next = draft.queue[draft.index];
        return { status: 'done', mode: 'local', reply: `Got it — I won't mark ${current.courseName} as missed; I'll ask the scheduler to move it. Did you complete your ${next.courseName} session?`, mutated: false };
      }
      draft.stage = 'wrapup';
      return { status: 'done', mode: 'local', reply: `Got it — I won't mark ${current.courseName} as missed; I'll ask the scheduler to move it. Any extra study ahead of schedule, or availability/commitment changes for tomorrow? Otherwise say "no" and I'll summarize your check-in.`, mutated: false };
    }
    if (mins !== undefined && mins > 0) {
      report = { sessionId: current.sessionId, actualMinutes: mins, status: 'completed', ...(conf !== undefined ? { confidence: conf } : {}) };
    } else if (isNegative) {
      report = { sessionId: current.sessionId, actualMinutes: 0, status: 'missed', ...(conf !== undefined ? { confidence: conf } : {}) };
    } else if (isPositive) {
      report = { sessionId: current.sessionId, actualMinutes: current.plannedMinutes, status: 'completed', ...(conf !== undefined ? { confidence: conf } : {}) };
    }

    if (!report) {
      return {
        status: 'done',
        mode: 'local',
        reply: `Did you finish your ${current.plannedMinutes}-minute ${current.courseName} session, do part of it, or skip it today?`,
        mutated: false
      };
    }

    draft.reports.push(report);
    if (conf !== undefined) draft.confidence[current.courseId] = conf;
    if (/\b(worked ahead|extra|ahead of schedule)\b/i.test(lower)) draft.notes.push(text.trim());
    draft.index++;

    if (draft.index < draft.queue.length) {
      const next = draft.queue[draft.index];
      const ack = report.status === 'missed'
        ? `Got it, I'll mark ${current.courseName} as missed.`
        : report.actualMinutes < current.plannedMinutes
          ? `Okay, ${report.actualMinutes} minutes for ${current.courseName}.`
          : `Nice work on ${current.courseName}.`;
      return {
        status: 'done',
        mode: 'local',
        reply: `${ack} Did you complete your ${next.courseName} session?`,
        mutated: false
      };
    }

    draft.stage = 'wrapup';
    return {
      status: 'done',
      mode: 'local',
      reply: `Got it. Any extra study ahead of schedule, or changes to your availability or commitments for tomorrow? Otherwise say "no" and I'll summarize your check-in.`,
      mutated: false
    };
  }

  // stage === 'wrapup'
  if (/^(no|nope|nothing|none|all good|that's it|thats it|not really|save|confirm)\b/i.test(lower)) {
    return buildCheckInConfirmation(ctx, draft);
  }

  const extra = extractCommitmentOrAvailability(ctx, text);
  if (extra) {
    draft.extraActions.push(extra);
  } else {
    const mentioned = findMentionedCourse(ctx, text);
    if (mentioned) {
      const c = resolveCourse(ctx, mentioned);
      const conf = parseConfidenceChange(text, c.confidence);
      if (conf !== undefined) draft.confidence[c.id] = conf;
    }
    draft.notes.push(text.trim());
  }
  return buildCheckInConfirmation(ctx, draft);
}

function normalizeTypos(raw: string): string {
  return raw
    .replace(/\bc+a+n+c+[ae]?l+e?d?\b/gi, 'cancel')
    .replace(/\btom+or+ow\b/gi, 'tomorrow')
    .replace(/\bdel[ae]?te\b/gi, 'delete')
    .replace(/\bscheudle\b/gi, 'schedule')
    .replace(/\bcalander\b/gi, 'calendar');
}

function filterBySourceTime(list: StudentContext['commitments'], sourceText: string) {
  if (list.length <= 1) return list;
  const sourceRange = extractTimeRange(sourceText);
  if (sourceRange) {
    const exactBoth = list.filter(c => c.start.slice(11, 16) === sourceRange.startTime && c.end.slice(11, 16) === sourceRange.endTime);
    if (exactBoth.length) return exactBoth;
    const exactStart = list.filter(c => c.start.slice(11, 16) === sourceRange.startTime);
    if (exactStart.length) return exactStart;
  }
  const single = extractSingleTime(sourceText);
  if (single) {
    const exactStart = list.filter(c => c.start.slice(11, 16) === single);
    if (exactStart.length) return exactStart;
  }
  return list;
}

function findMatchingCommitments(ctx: StudentContext, text: string, session: SessionState) {
  const lower = text.toLowerCase();
  const dateToken = findDateToken(text);
  const targetDate = dateToken ? resolveDate(ctx, dateToken) : undefined;
  const upcoming = ctx.commitments.filter(c => c.start.slice(0, 10) >= ctx.today);
  const byDate = targetDate ? upcoming.filter(c => c.start.slice(0, 10) === targetDate) : upcoming;

  // Match by meaningful keywords in commitment title
  const keywordAliases: Array<[RegExp, RegExp]> = [
    [/\b(party|partying)\b/i, /party/i],
    [/\b(hang ?out|going out|friends)\b/i, /hangout|friends|party|going out|social/i],
    [/\b(break|day off|rest)\b/i, /break|rest/i],
    [/\b(work|shift|caf[eé])\b/i, /work|shift|caf[eé]/i],
    [/\b(dentist|doctor|appointment)\b/i, /dentist|doctor|appointment/i],
    [/\b(seminar|meeting|lab)\b/i, /seminar|meeting|lab/i]
  ];
  for (const [queryRe, titleRe] of keywordAliases) {
    if (queryRe.test(lower)) {
      const hits = byDate.filter(c => titleRe.test(c.title));
      if (hits.length) return filterBySourceTime(hits, text);
      const anyDateHits = upcoming.filter(c => titleRe.test(c.title));
      if (anyDateHits.length && !targetDate) return filterBySourceTime(anyDateHits, text);
      return []; // User named a specific event type on a specific date and none matched
    }
  }
  // Direct title word match
  const direct = byDate.filter(c => c.title.toLowerCase().split(/\s+/).some(w => w.length >= 4 && lower.includes(w)));
  if (direct.length) return filterBySourceTime(direct, text);

  // Contextual pronoun ("that", "it") -> last commitment touched in this session
  if (/\b(that|it)\b/i.test(lower) && session.lastCommitmentId) {
    const last = upcoming.find(c => c.id === session.lastCommitmentId);
    if (last) return [last];
  }
  // If user specified a time (e.g. "My 2pm-4pm event") -> match by time
  const sourceRange = extractTimeRange(text);
  const sourceSingle = !sourceRange ? extractSingleTime(text) : null;
  if (sourceRange || sourceSingle) {
    const timeHits = byDate.filter(c => sourceRange
      ? c.start.slice(11, 16) === sourceRange.startTime && c.end.slice(11, 16) === sourceRange.endTime
      : c.start.slice(11, 16) === sourceSingle);
    if (timeHits.length) return timeHits;
  }
  // If user only specified a date (e.g. "I'm free tomorrow after all") -> return commitments on that date
  if (targetDate) return byDate;
  return [];
}

function splitModificationClauses(text: string): { source: string; dest: string } | null {
  // 1. Explicit directional transition phrases (highest priority: cleanly separates original event from new destination)
  const explicitDir = /\b(?:(?:got|was|is|has been)\s+(?:moved|pushed(?:\s+back)?|changed|shifted|rescheduled)\s+to|(?:moved|pushed(?:\s+back)?|changed|shifted|rescheduled)\s+to|is\s+now(?:\s+(?:at|on))?|now\s+(?:at|on))\b/i;
  const m1 = explicitDir.exec(text);
  if (m1 && m1.index !== undefined) {
    return { source: text.slice(0, m1.index).trim(), dest: text.slice(m1.index + m1[0].length).trim() };
  }
  // 2. "Move/reschedule/change <event> [from <origDateOrTime>] to <destDateOrTime>"
  const toDest = /\bto\s+((?:(?:this|next)\s+\w+day|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2}|(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight).*)$/i;
  // Find the LAST " to <dest>" when there is a "from X to Y" or single "to <dest>"
  const fromDateToDate = /\bfrom\s+((?:this|next)\s+\w+day|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\s+to\s+(.+)$/i.exec(text);
  if (fromDateToDate && fromDateToDate.index !== undefined) {
    const source = text.slice(0, fromDateToDate.index + `from ${fromDateToDate[1]}`.length).trim();
    return { source, dest: fromDateToDate[2].trim() };
  }
  const m2 = toDest.exec(text);
  if (m2 && m2.index !== undefined) {
    return { source: text.slice(0, m2.index).trim(), dest: m2[1].trim() };
  }
  return null;
}

// ---------- Deterministic standalone intent router (fallback when no LLM key is set) ----------
function routeLocally(ctx: StudentContext, raw: string, session: SessionState):
  | { name: string; args: Record<string, unknown> }
  | { conversational: string }
  | { startCheckIn: true }
  | { directCheckIn: { title: string; args: Record<string, unknown> } }
  | { customAction: { tool: 'remove_commitment' | 'edit_commitment'; title: string; args: Record<string, unknown> } }
  | null {
  const text = normalizeTypos(raw.trim());
  const lower = text.toLowerCase();

  // ---- ACTION-FIRST: Explicit negation, cancellation, deletion & editing BEFORE any creation rules ----

  // A1. "Don't move my calculus session" / protect existing study session
  if (/\b(don't|do not|dont)\s+(move|change|touch|reschedule)\b/i.test(lower)) {
    return { conversational: 'Understood — I will leave your existing study session where it is and make no changes.' };
  }

  // A2. "Don't schedule anything for tomorrow" -> protect tomorrow as a rest/no-study day
  if (/\b(don't|do not|dont)\s+schedule\s+(?:anything|any\s+(?:study|sessions?|work|tasks?))\b/i.test(lower)) {
    const dateToken = findDateToken(text) ?? 'today';
    const targetDate = resolveDate(ctx, dateToken);
    const weekday = (() => { const d = new Date(`${targetDate}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; })();
    const avail = ctx.availability.filter(a => a.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
    return { name: 'add_commitment', args: { title: 'Personal break', date: dateToken, startTime: avail[0]?.startTime ?? '14:00', endTime: avail.at(-1)?.endTime ?? '20:00', postponeDay: true } };
  }

  // A3. Cancel / delete / remove commitment OR "Actually, I'm not going out anymore" / "I'm free tomorrow after all" / "Cancel that" / "I changed my mind" / "Put my study sessions back"
  const isCancelIntent =
    /\b(cancel|delete|remove|drop|undo|never ?mind|changed my mind|not going|no longer|free .* after all|i'?m free|put my study sessions back|restore my study)\b/i.test(lower)
    && !/\b(add|schedule|have a)\b/i.test(lower);
  if (isCancelIntent) {
    if (session.hasPendingConfirm && /^(?:actually,?\s*)?(cancel(?: that)?|never ?mind|i changed my mind)\.?$/i.test(lower)) {
      session.hasPendingConfirm = false;
      session.personalTime = undefined;
      return { conversational: 'Okay, cancelled — no changes were made.' };
    }
    const matches = findMatchingCommitments(ctx, text, session);
    if (matches.length === 1) {
      const target = matches[0];
      return {
        customAction: {
          tool: 'remove_commitment',
          title: `Cancel ${target.title}`,
          args: { commitmentId: target.id }
        }
      };
    }
    if (matches.length > 1) {
      const list = matches.map(c => `"${c.title}" (${c.start.slice(0, 10)} ${c.start.slice(11, 16)}–${c.end.slice(11, 16)})`).join(', ');
      return { conversational: `Which commitment would you like to cancel? I found: ${list}.` };
    }
    if (/\b(free|put my study sessions back|restore my study)\b/i.test(lower)) {
      return { name: 'replan_schedule', args: { reason: `Student is free again (${text}); restore study allocations.` } };
    }
    return { conversational: `I couldn't find a matching commitment to cancel.${ctx.commitments.length ? ` Your current commitments are: ${ctx.commitments.map(c => `${c.title} (${c.start.slice(0, 10)})`).join(', ')}.` : ''}` };
  }

  // A4. Move / resize / extend / rename an existing commitment
  const normLower = normalizeSpeechTimes(lower);
  const isRenameCommitment = /\brename\b.*\bto\b/i.test(lower);
  const relResizeMatch = normLower.match(/\b(?:got\s+)?(extended|lengthened|shortened|cut)\s+by\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i)
    ?? normLower.match(/\b(extend|lengthen|shorten)\b.*\bby\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i);
  const isAbsResizeCommitment = !relResizeMatch && /\bmake (?:it|that|my \w+)\b.*\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i.test(normLower);
  const isMoveCommitment = !/\b(all|reviews?|tasks?|sessions?|studying)\b/i.test(lower) && (
    /\b(move|moved|reschedule|rescheduled|changed to|pushed(?: back)? to|shifted to|is now|instead)\b/i.test(lower)
  );

  if (isMoveCommitment || Boolean(relResizeMatch) || isAbsResizeCommitment || isRenameCommitment) {
    const split = isMoveCommitment ? splitModificationClauses(text) : null;
    const lookupText = relResizeMatch
      ? text.slice(0, text.toLowerCase().indexOf(relResizeMatch[1].toLowerCase())).trim() || text
      : split
        ? split.source
        : text.replace(/\bto\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i, '');
    const matches = findMatchingCommitments(ctx, lookupText, session);
    if (matches.length === 1) {
      const target = matches[0];
      const tz = ctx.profile.timezone || 'America/Toronto';
      const origDurMin = Math.max(15, durationMinutesBetween(target.start, target.end));
      const origStartClock = target.start.slice(11, 16);
      const beforeLabel = `${formatClockRange(target.start, target.end)} (${origDurMin} min)`;

      if (isRenameCommitment) {
        const newTitle = text.match(/\bto\s+(.+)$/i)?.[1]?.replace(/[.!?]+$/, '').trim();
        if (newTitle) {
          if (newTitle === target.title) {
            return { conversational: `"${target.title}" already has that name — no changes needed.` };
          }
          return { customAction: { tool: 'edit_commitment', title: `Rename ${target.title}`, args: { commitmentId: target.id, title: newTitle, start: target.start, end: target.end, description: `Rename "${target.title}" to "${newTitle}"` } } };
        }
      }

      if (relResizeMatch) {
        const verb = relResizeMatch[1].toLowerCase();
        const amount = Number(relResizeMatch[2]);
        const unit = relResizeMatch[3].toLowerCase();
        const deltaMin = (unit.startsWith('h') ? Math.round(amount * 60) : Math.round(amount)) * (/short|cut/.test(verb) ? -1 : 1);
        const newDurMin = Math.max(15, origDurMin + deltaMin);
        const newEnd = addMinutesToLocal(target.start, newDurMin, tz);
        if (newEnd === target.end) {
          return { conversational: `"${target.title}" is already ${beforeLabel} — no changes needed.` };
        }
        const afterLabel = `${formatClockRange(target.start, newEnd)} (${newDurMin} min)`;
        return {
          customAction: {
            tool: 'edit_commitment',
            title: `Update ${target.title}`,
            args: {
              commitmentId: target.id,
              title: target.title,
              start: target.start,
              end: newEnd,
              description: `Update "${target.title}" from ${beforeLabel} to ${afterLabel}`
            }
          }
        };
      }

      if (isAbsResizeCommitment) {
        const mins = parseMinutesMention(normalizeSpeechTimes(text));
        if (mins && mins >= 15) {
          const newEnd = addMinutesToLocal(target.start, mins, tz);
          if (newEnd === target.end) {
            return { conversational: `"${target.title}" is already ${beforeLabel} — no changes needed.` };
          }
          const afterLabel = `${formatClockRange(target.start, newEnd)} (${mins} min)`;
          return {
            customAction: {
              tool: 'edit_commitment',
              title: `Update ${target.title}`,
              args: {
                commitmentId: target.id,
                title: target.title,
                start: target.start,
                end: newEnd,
                description: `Update "${target.title}" from ${beforeLabel} to ${afterLabel}`
              }
            }
          };
        }
      }

      if (isMoveCommitment && split) {
        const destDateToken = findDateToken(split.dest);
        const destRanges = extractAllTimeRanges(split.dest);
        const destRange = destRanges.at(-1) ?? null;
        const destSingle = !destRange ? extractSingleTime(split.dest) : null;

        if (destDateToken || destRange || destSingle) {
          const newDate = destDateToken ? resolveDate(ctx, destDateToken) : target.start.slice(0, 10);
          const newStartClock = destRange?.startTime ?? destSingle ?? origStartClock;
          const newStart = localTimestamp(newDate, newStartClock, tz);
          let newEnd: string;
          if (destRange) {
            const endDate = destRange.endNextDay ? addDays(newDate, 1) : newDate;
            newEnd = localTimestamp(endDate, destRange.endTime, tz);
          } else {
            newEnd = addMinutesToLocal(newStart, origDurMin, tz);
          }
          if (newStart === target.start && newEnd === target.end) {
            return { conversational: `"${target.title}" is already scheduled for ${beforeLabel} — no changes needed.` };
          }
          const newDurMin = durationMinutesBetween(newStart, newEnd);
          const afterLabel = `${formatClockRange(newStart, newEnd)} (${newDurMin} min)`;
          return {
            customAction: {
              tool: 'edit_commitment',
              title: `Move ${target.title}`,
              args: {
                commitmentId: target.id,
                title: target.title,
                start: newStart,
                end: newEnd,
                description: `Move "${target.title}" from ${beforeLabel} to ${afterLabel}`
              }
            }
          };
        }
      }
    }
  }

  // 0a. Caught up / ahead / finished early ("I'm already caught up with calculus", "I finished my assignment early")
  // Never fabricate completed study sessions/minutes or alter confidence unless explicitly stated.
  if (/\b(caught up|all caught up|ahead in|ahead with|on top of|finished (?:my |the )?(?:assignment|homework|lab|paper|project|work)?\s*early)\b/i.test(lower)) {
    const courseQuery = findMentionedCourse(ctx, text);
    if (!courseQuery) {
      if (/\bfinished\b.*\bearly\b/i.test(lower)) {
        return { name: 'replan_schedule', args: { reason: 'Student finished academic work early; reduce unnecessary upcoming study allocations.' } };
      }
      return { conversational: `Nice! Which course are you caught up in? Your courses are ${ctx.courses.map(c => c.name).join(', ')}.` };
    }
    const course = resolveCourse(ctx, courseQuery);
    const explicitConf = parseConfidenceChange(text, course.confidence);
    if (explicitConf !== undefined) {
      return {
        directCheckIn: {
          title: `Update ${course.name} status`,
          args: {
            date: ctx.today,
            confidence: { [course.id]: explicitConf },
            note: `Student is caught up in ${course.name}; reduce/reallocate upcoming study allocations without logging unverified study minutes.`,
            reports: []
          }
        }
      };
    }
    return { name: 'replan_schedule', args: { reason: `Student is caught up in ${course.name}; reduce or reallocate upcoming study allocations. [SKIP_COURSE_DAY:${course.id}:${ctx.today}]` } };
  }

  // 0b. Finished everything today ("I finished everything I needed to do today")
  // Distinguish workload completion from actual time spent studying: ask before logging study minutes.
  if (/\b(finished everything|done (?:with )?everything|completed everything|did everything)\b.*\b(today|needed)\b/i.test(lower)) {
    const plannedToday = ctx.sessions.filter(s => s.date === ctx.today && s.status === 'planned');
    if (!plannedToday.length) {
      return { conversational: `All of your planned sessions for ${ctx.today} are already logged. Nice work!` };
    }
    session.awaitingFinishMinutes = true;
    const total = plannedToday.reduce((n, s) => n + s.durationMinutes, 0);
    return {
      conversational: `Great job finishing your work for today! You had ${plannedToday.length} sessions planned (${total} min total). Did you spend the full planned time on each, or roughly how many minutes per session (or say "just replan" to update your schedule without logging minutes)?`
    };
  }

  // 0c. Falling behind / struggling in a subject ("I'm falling behind in chemistry / physics", "I'm falling behind")
  if (/\b(falling behind|behind in|behind on|struggling (?:in|with)|having trouble (?:in|with)|need more time)\b/i.test(lower)) {
    const courseQuery = findMentionedCourse(ctx, text);
    if (!courseQuery) {
      session.awaitingBehindCourse = true;
      return { conversational: `I can boost priority and adjust your schedule for that course. Which of your courses do you mean? (${ctx.courses.map(c => `${c.name} [${c.code}]`).join(', ')})` };
    }
    const course = resolveCourse(ctx, courseQuery);
    const nextConf = Math.max(1, course.confidence - 1);
    return {
      directCheckIn: {
        title: `Boost ${course.name} priority`,
        args: {
          date: ctx.today,
          confidence: { [course.id]: nextConf },
          note: `Student is falling behind in ${course.name}; increase academic priority and allocate more study time.`,
          reports: []
        }
      }
    };
  }

  // 0d. Taking an intentional break ("I just want a break today", "I want to take tomorrow off")
  // Never treat an intentional break as failed study adherence (missed): protect it as a personal commitment + redistribute that day.
  if (/\b(want a break|need a break|take a break|taking a break|day off|rest day|take (?:today|tomorrow|\w+day) off)\b/i.test(lower)) {
    const dateToken = findDateToken(text) ?? 'today';
    const targetDate = resolveDate(ctx, dateToken);
    const weekday = (() => { const d = new Date(`${targetDate}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; })();
    const avail = ctx.availability.filter(a => a.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const startTime = avail[0]?.startTime ?? '14:00';
    const endTime = avail.at(-1)?.endTime ?? '20:00';
    return { name: 'add_commitment', args: { title: 'Personal break', date: dateToken, startTime, endTime, postponeDay: true } };
  }

  // 0e. Protecting personal time ("I want to go out with my friends tonight", "I wanna party tomorrow push back all my tasks", "I have a hangout tomorrow 4:00 p.m. to 6:00 p.m.", "I'm busy tomorrow")
  if (/\b(go out|hang ?out|see friends|with (?:my )?friends|party|celebrate|date night|movie night|personal time|take tonight off|busy (?:today|tonight|tomorrow))\b/i.test(lower)) {
    const tr = extractTimeRange(text);
    const date = findDateToken(text) ?? 'today';
    const postponeDay = wantsDayPostponed(text);
    const title = /hang ?out/i.test(lower) ? 'Hangout' : /party|celebrate/i.test(lower) ? 'Party' : /friends/i.test(lower) ? 'Time with friends' : /busy/i.test(lower) ? 'Personal commitment' : 'Personal time';
    if (tr) {
      return { name: 'add_commitment', args: { title, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) } };
    }
    session.personalTime = { title, date, postponeDay, reasonHint: text };
    return { conversational: `Sounds good — what time would you like me to protect for "${title}" ${date === 'today' ? 'today' : date} (for example, "6 PM to 10 PM" or "all day") so I can ${postponeDay ? 'protect that time and move your tasks off that day' : 'reorganize your study sessions around it'}?` };
  }

  // 0. Evening check-in trigger
  if (/\b(done studying|finished studying|evening check-?in|check in for today|check in with my day|wrap up (?:my )?(?:day|studying)|done for today)\b/i.test(lower)) {
    return { startCheckIn: true };
  }

  // 1. Morning briefing / priority coaching
  if (/\b(morning briefing|daily briefing|briefing|what should i study|what to study|what should i (?:focus on|prioritize)|which (?:course|class|subject) (?:should i|needs)|am i behind|unfinished work)\b/i.test(lower)) {
    return { name: 'get_daily_briefing', args: {} };
  }

  // 2. Approve schedule change
  if (/\b(approve|accept|apply|confirm)\b.*\b(schedule|change|proposal|plan)\b|\bapprove it\b/i.test(lower)) {
    return { name: 'approve_schedule_change', args: {} };
  }

  // 3. Record grade
  const gradeMatch = text.match(/\b(?:got|scored|received|earned|grade(?:d)?(?:\s+(?:of|is|was))?|mark(?:\s+of)?)\s+(?:a\s+)?(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)?/i)
    || text.match(/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)\s+(?:on|in|for)\b/i);
  if (gradeMatch && /\b(midterm|quiz|final|exam|assignment|test|lab|paper|project|grade|percent|%)\b/i.test(lower) && !/\b(goal|target|aim|want to get)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    const assessMatch = text.match(/\b(quiz\s*\d*|midterm|final(?:\s+exam)?|exam\s*\d*|assignment\s*\d*|lab\s*\d*)\b/i);
    if (course && assessMatch) {
      return { name: 'record_grade', args: { course, assessment: assessMatch[1], gradePercent: Number(gradeMatch[1]) } };
    }
  }

  // 4. Update academic goal
  if (/\b(goal|target|aim|weekly study|study goal|raise my .* goal|hours a week)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    if (course) {
      const targetMatch = text.match(/\b(\d{1,3})\s*(?:%|percent)\b/i) || text.match(/\b(?:target|goal|to)\s+(\d{1,3})\b/i);
      const hoursMatch = text.match(/\b(\d+(?:\.\d+)?)\s*hours?\b/i);
      const minsMatch = text.match(/\b(\d+)\s*(?:minutes?|mins?)\b/i);
      const args: Record<string, unknown> = { course };
      if (targetMatch) args.targetGrade = Number(targetMatch[1]);
      if (hoursMatch) args.weeklyMinutes = Math.round(Number(hoursMatch[1]) * 60);
      else if (minsMatch) args.weeklyMinutes = Number(minsMatch[1]);
      if (args.targetGrade !== undefined || args.weeklyMinutes !== undefined) return { name: 'update_goal', args };
    }
  }

  // 5. Commitment or availability
  const extra = extractCommitmentOrAvailability(ctx, text);
  if (extra) return { name: extra.tool, args: extra.args };

  // 6. Study adherence
  if (/\b(skipped|missed|didn't study|did not study|finished|completed|studied|did \d+ min|only managed)\b/i.test(lower)) {
    const course = findMentionedCourse(ctx, text);
    if (course) {
      const status = /\b(skipped|missed|didn't|did not)\b/i.test(lower) ? 'missed' : 'completed';
      const mins = parseMinutesMention(text);
      const c = resolveCourse(ctx, course);
      const conf = parseConfidenceChange(text, c.confidence);
      const date = findDateToken(text);
      return {
        name: 'log_study',
        args: {
          course, status,
          ...(mins !== undefined && status === 'completed' ? { actualMinutes: mins } : {}),
          ...(conf !== undefined ? { confidence: conf } : {}),
          ...(date ? { date } : {})
        }
      };
    }
  }

  // 7. Re-plan schedule
  if (/\b(re-?plan|reschedule|rebalance|adjust my (?:plan|schedule))\b/i.test(lower)) {
    return { name: 'replan_schedule', args: { reason: text } };
  }

  // 8. Schedule lookup
  if (/\b(schedule|calendar|sessions?|commitments?|what do i have|what's on|whats on)\b/i.test(lower)) {
    const date = findDateToken(text);
    if (date && !/\bweek\b/i.test(lower)) return { name: 'get_schedule', args: { start: date, end: date } };
    return { name: 'get_schedule', args: { start: date ?? 'today' } };
  }

  // 9. Progress
  if (/\b(progress|how many minutes|how much have i studied|average grade|study stats)\b/i.test(lower)) {
    return { name: 'get_progress', args: {} };
  }

  // 10. Academic overview
  if (/\b(overview|summary|courses?|deadlines?|grades?|how am i doing|upcoming|status|planner)\b/i.test(lower)) {
    return { name: 'planner_overview', args: {} };
  }

  // 11. General greetings & conversational coaching
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|help)\b/i.test(lower)) {
    if (/good morning/i.test(lower)) return { name: 'get_daily_briefing', args: {} };
    if (/good evening/i.test(lower)) return { startCheckIn: true };
    if (/thanks|thank you/i.test(lower)) return { conversational: "You're welcome! Let me know whenever you want a morning briefing, evening check-in, or schedule update." };
    const b = buildMorningBriefing(ctx, ctx.today);
    return {
      conversational: `Hi ${ctx.profile.name.split(' ')[0]}! Today (${ctx.today}) you have ${b.briefing.plannedMinutes} minutes planned. Ask for your "morning briefing", say "I'm done studying for today" for an evening check-in, or tell me a grade, commitment, or availability change.`
    };
  }

  return null;
}

// ---------- Main entry point ----------
export async function handleVoiceCommand(services: ApplicationServices, input: VoiceCommandInput): Promise<AssistantResponse> {
  try {
    return await executeVoiceCommand(services, input);
  } catch (err) {
    if (err instanceof ToolError) throw new ServiceError(err.code, err.message);
    throw err;
  }
}

async function executeCheckInConfirmation(services: ApplicationServices, tools: Map<string, ToolDefinition>, args: Record<string, unknown>): Promise<AssistantResponse> {
  const mode = process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY ? 'gemini' : 'local';
  const date = String(args.date ?? '');
  const confidence = (args.confidence as Record<string, number>) ?? {};
  const note = String(args.note ?? 'Evening check-in');
  const reports = (args.reports as StudyReport[]) ?? [];
  const extraActions = (args.extraActions as ExtraAction[] | undefined) ?? [];

  const checkInResult = await services.submitCheckIn({ date, confidence, note, reports });
  let proposal = checkInResult.proposal;

  // Apply any additional commitment/availability updates gathered during the check-in, then refresh proposal cleanly.
  if (extraActions.length) {
    for (const extra of extraActions) {
      const t = tools.get(extra.tool);
      if (t) await t.run(extra.args);
    }
    proposal = await services.previewScheduleChanges({ reason: 'Adaptation after evening check-in and schedule updates' });
  }

  // Auto-apply minor schedule changes per CONTRACTS.md; leave major changes pending explicit approval.
  if (proposal.severity === 'minor' && proposal.status === 'pending') {
    try {
      proposal = await services.applyScheduleChanges({ proposalId: proposal.id, approved: false });
    } catch (e) {
      if ((e as { code?: string })?.code !== 'STALE_PROPOSAL') throw e;
    }
  }

  const ctx = await services.getStudentContext({});
  const schedule = describeProposal(ctx, proposal);
  const reply = `Saved your evening check-in (${reports.length} session ${reports.length === 1 ? 'report' : 'reports'}${Object.keys(confidence).length ? `, ${Object.keys(confidence).length} confidence update(s)` : ''}${extraActions.length ? `, ${extraActions.length} schedule update(s)` : ''}). ${schedule.message}`;
  const card = buildProposalCard(schedule);
  return { status: 'done', mode, reply, tool: 'submit_check_in', mutated: true, schedule, ...(card ? { card } : {}), data: { checkIn: checkInResult.checkIn, schedule } };
}

async function executeVoiceCommand(services: ApplicationServices, input: VoiceCommandInput): Promise<AssistantResponse> {
  const tools = new Map(createTools(services).map(t => [t.name, t]));
  const ctx = await services.getStudentContext({});
  const session = getSession(input.sessionId || input.conversationId, ctx.semester.id);

  // Confirmation execution path: user explicitly approved a pending acting tool.
  if ('confirm' in input) {
    session.hasPendingConfirm = false;
    if (input.confirm.tool === 'submit_check_in') {
      const res = await executeCheckInConfirmation(services, tools, input.confirm.args);
      session.checkIn = undefined;
      recordTurn(session, 'assistant', res.reply);
      return res;
    }
    if (input.confirm.tool === 'remove_commitment' || input.confirm.tool === 'edit_commitment') {
      const mode = process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY ? 'gemini' : 'local';
      const id = String(input.confirm.args.commitmentId ?? '');
      const existing = ctx.commitments.find(c => c.id === id);
      if (!existing) throw new ServiceError('NOT_FOUND', 'That commitment was not found.');

      if (input.confirm.tool === 'edit_commitment') {
        const nextTitle = String(input.confirm.args.title ?? existing.title);
        const nextStart = String(input.confirm.args.start ?? existing.start);
        const nextEnd = String(input.confirm.args.end ?? existing.end);
        // No-op guard: never report success or trigger unnecessary rescheduling if nothing actually changed.
        if (nextTitle === existing.title && nextStart === existing.start && nextEnd === existing.end) {
          const reply = `No change was made because "${existing.title}" is already scheduled for ${formatClockRange(existing.start, existing.end)}.`;
          recordTurn(session, 'assistant', reply);
          return { status: 'done', mode, reply, tool: 'edit_commitment', mutated: false };
        }
      }

      const nextCommitments = input.confirm.tool === 'remove_commitment'
        ? ctx.commitments.filter(c => c.id !== id)
        : ctx.commitments.map(c => c.id === id ? { ...c, title: String(input.confirm.args.title ?? c.title), start: String(input.confirm.args.start ?? c.start), end: String(input.confirm.args.end ?? c.end) } : c);
      await services.updateAvailability({ availability: ctx.availability, commitments: nextCommitments });
      if (input.confirm.tool === 'remove_commitment') {
        if (session.lastCommitmentId === id) session.lastCommitmentId = undefined;
      } else {
        session.lastCommitmentId = id;
      }
      const updatedCtx = await services.getStudentContext({});
      const persisted = updatedCtx.commitments.find(c => c.id === id);
      if (input.confirm.tool === 'edit_commitment') {
        const expectedStart = String(input.confirm.args.start ?? existing.start);
        const expectedEnd = String(input.confirm.args.end ?? existing.end);
        if (!persisted || persisted.start !== expectedStart || persisted.end !== expectedEnd) {
          throw new ServiceError('CONFLICT', `Could not verify the updated time for "${existing.title}".`);
        }
      }
      const latestProp = updatedCtx.proposals.at(-1);
      const proposal = latestProp && latestProp.sourceRevision === updatedCtx.revision
        ? latestProp
        : await services.previewScheduleChanges({ reason: input.confirm.tool === 'remove_commitment' ? `Removed commitment "${existing.title}"` : `Updated commitment "${existing.title}"` });
      const finalCtx = await services.getStudentContext({});
      const schedule = describeProposal(finalCtx, proposal);
      const actionMsg = input.confirm.tool === 'remove_commitment'
        ? `Cancelled "${existing.title}" and freed up that time.`
        : `Updated "${persisted!.title}" from ${formatClockRange(existing.start, existing.end)} (${durationMinutesBetween(existing.start, existing.end)} min) to ${formatClockRange(persisted!.start, persisted!.end)} (${durationMinutesBetween(persisted!.start, persisted!.end)} min).`;
      const reply = `${actionMsg} ${schedule.message}`;
      const card = buildProposalCard(schedule);
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode, reply, tool: input.confirm.tool, mutated: true, schedule, ...(card ? { card } : {}) };
    }
    const tool = tools.get(input.confirm.tool);
    if (!tool) throw new ServiceError('NOT_FOUND', `Unknown tool "${input.confirm.tool}".`);
    const { postponeDay, ...toolArgs } = input.confirm.args as Record<string, unknown> & { postponeDay?: boolean };
    let data = await tool.run(toolArgs);
    if (tool.name === 'add_commitment' && (data.saved as { id?: string } | undefined)?.id) {
      session.lastCommitmentId = (data.saved as { id: string }).id;
    }
    // If the student also asked to push back / clear all flexible work on that commitment's day,
    // trigger the real scheduling engine with [POSTPONE_DAY:YYYY-MM-DD] so all sessions on that day redistribute!
    if (tool.name === 'add_commitment' && postponeDay) {
      const savedDate = (data.saved as { date?: string } | undefined)?.date;
      if (savedDate) {
        const refreshed = await services.previewScheduleChanges({
          reason: `Protected "${String(toolArgs.title)}" and moved flexible study sessions off ${savedDate} [POSTPONE_DAY:${savedDate}]`
        });
        const updatedCtx = await services.getStudentContext({});
        const schedule = describeProposal(updatedCtx, refreshed);
        data = { ...data, schedule, message: `Added "${String(toolArgs.title)}" on ${savedDate} and proposed moving that day's study sessions to upcoming days. ${schedule.message}` };
      }
    }
    const schedule = data.schedule as ScheduleSummary | undefined;
    const reply = typeof data.message === 'string' ? data.message : formatReadReply(tool.name, data);
    const card = buildProposalCard(schedule);
    recordTurn(session, 'assistant', reply);
    return {
      status: 'done',
      mode: process.env.OPENAI_API_KEY ? 'openai' : process.env.GEMINI_API_KEY ? 'gemini' : 'local',
      reply,
      tool: tool.name,
      mutated: !tool.readOnly,
      ...(schedule ? { schedule } : {}),
      ...(card ? { card } : {}),
      data
    };
  }

  recordTurn(session, 'user', input.text);

  // 1. Try configured LLM with full conversation history first (if API key is set).
  let picked: LlmPick | null = null;
  try {
    picked = (await callOpenAI(ctx, session.messages)) ?? (await callGemini(ctx, session.messages));
  } catch (err) {
    console.error('LLM routing failed, falling back to local coach:', err instanceof Error ? err.message : err);
  }

  if (picked) {
    if (!picked.tool) {
      const reply = picked.text || 'How can I help with your study plan?';
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode: picked.mode, reply, mutated: false };
    }
    if (picked.tool.name === 'submit_check_in') {
      const summary = summarizePendingAction(ctx, 'submit_check_in', 'Save evening check-in', picked.tool.args);
      recordTurn(session, 'assistant', summary);
      return {
        status: 'needs_confirmation',
        mode: picked.mode,
        reply: summary,
        tool: 'submit_check_in',
        mutated: false,
        pendingAction: { tool: 'submit_check_in', title: 'Save evening check-in', summary, args: picked.tool.args }
      };
    }
    const tool = tools.get(picked.tool.name);
    if (!tool) throw new ServiceError('NOT_FOUND', `Selected tool "${picked.tool.name}" is not registered.`);
    if (tool.readOnly) {
      const data = await tool.run(picked.tool.args);
      const reply = formatReadReply(tool.name, data);
      const card = tool.name === 'get_daily_briefing' ? buildBriefingCard(ctx) : undefined;
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode: picked.mode, reply, tool: tool.name, mutated: false, ...(card ? { card } : {}), data };
    }
    const summary = summarizePendingAction(ctx, tool.name, tool.title, picked.tool.args);
    recordTurn(session, 'assistant', summary);
    return {
      status: 'needs_confirmation',
      mode: picked.mode,
      reply: summary,
      tool: tool.name,
      mutated: false,
      pendingAction: { tool: tool.name, title: tool.title, summary, args: picked.tool.args }
    };
  }

  // 2a. Local fallback: complete a pending "finished everything" actual-minutes follow-up
  if (session.awaitingFinishMinutes) {
    session.awaitingFinishMinutes = undefined;
    const lowerReply = input.text.trim().toLowerCase();
    const plannedToday = ctx.sessions.filter(s => s.date === ctx.today && s.status === 'planned');
    if (/\b(just replan|without logging|don't log|no minutes)\b/i.test(lowerReply)) {
      const args = { reason: `Student completed today's academic workload (${ctx.today}) without logging study minutes.` };
      const summary = summarizePendingAction(ctx, 'replan_schedule', 'Re-plan schedule', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'replan_schedule', mutated: false, pendingAction: { tool: 'replan_schedule', title: 'Re-plan schedule', summary, args } };
    }
    const perSessionMins = parseMinutesMention(input.text);
    const usePlanned = perSessionMins === undefined && /\b(yes|yeah|yep|full|planned|all of it)\b/i.test(lowerReply);
    if (perSessionMins !== undefined || usePlanned) {
      const args = {
        date: ctx.today,
        confidence: {},
        note: `Student finished today's planned work (${perSessionMins !== undefined ? `${perSessionMins} min per session` : 'full planned times'}).`,
        reports: plannedToday.map(s => ({ sessionId: s.id, actualMinutes: perSessionMins ?? s.durationMinutes, status: 'completed' as const }))
      };
      const summary = summarizePendingAction(ctx, 'submit_check_in', 'Save completed study sessions', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'submit_check_in', mutated: false, pendingAction: { tool: 'submit_check_in', title: 'Save completed study sessions', summary, args } };
    }
  }

  // 2b. Local fallback: complete a pending "falling behind" course follow-up
  if (session.awaitingBehindCourse) {
    session.awaitingBehindCourse = undefined;
    const courseQuery = findMentionedCourse(ctx, input.text);
    if (courseQuery) {
      const course = resolveCourse(ctx, courseQuery);
      const nextConf = Math.max(1, course.confidence - 1);
      const args = { date: ctx.today, confidence: { [course.id]: nextConf }, note: `Student is falling behind in ${course.name}; increase academic priority and allocate more study time.`, reports: [] };
      const summary = summarizePendingAction(ctx, 'submit_check_in', `Boost ${course.name} priority`, args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'submit_check_in', mutated: false, pendingAction: { tool: 'submit_check_in', title: `Boost ${course.name} priority`, summary, args } };
    }
  }

  // 2c. Local fallback: complete a pending personal-time follow-up ("from 6:00 p.m. to 10:00 p.m." or "all day")
  if (session.personalTime) {
    const tr = extractTimeRange(input.text);
    const allDay = /\ball day\b|\bwhole day\b/i.test(input.text);
    if (tr || allDay) {
      const { title, date, postponeDay } = session.personalTime;
      session.personalTime = undefined;
      const args: Record<string, unknown> = tr
        ? { title, date, startTime: tr.startTime, endTime: tr.endTime, ...(postponeDay ? { postponeDay: true } : {}) }
        : { title, date, startTime: '09:00', endTime: '21:00', ...(postponeDay ? { postponeDay: true } : {}) };
      const summary = summarizePendingAction(ctx, 'add_commitment', 'Add commitment', args);
      recordTurn(session, 'assistant', summary);
      return { status: 'needs_confirmation', mode: 'local', reply: summary, tool: 'add_commitment', mutated: false, pendingAction: { tool: 'add_commitment', title: 'Add commitment', summary, args } };
    }
    if (/^(cancel|never ?mind|no)$/i.test(input.text.trim())) {
      session.personalTime = undefined;
      const reply = 'Okay, I won\'t block off that time.';
      recordTurn(session, 'assistant', reply);
      return { status: 'done', mode: 'local', reply, mutated: false };
    }
  }

  // 2b. Local fallback: continue active multi-turn evening check-in if one is in progress.
  if (session.checkIn) {
    const step = advanceCheckIn(ctx, session, input.text);
    if (step) {
      recordTurn(session, 'assistant', step.reply);
      return step;
    }
  }

  // 3. Local standalone / coaching router.
  const routed = routeLocally(ctx, input.text, session);
  if (!routed) {
    const reply = 'I did not catch a specific planner action there. You can ask for your morning briefing, say "I\'m done studying for today" for an evening check-in, ask about your schedule, record a grade, or add a commitment.';
    recordTurn(session, 'assistant', reply);
    return { status: 'done', mode: 'local', reply, mutated: false };
  }
  if ('startCheckIn' in routed) {
    const res = startCheckIn(ctx, session);
    recordTurn(session, 'assistant', res.reply);
    return res;
  }
  if ('directCheckIn' in routed) {
    const summary = summarizePendingAction(ctx, 'submit_check_in', routed.directCheckIn.title, routed.directCheckIn.args);
    recordTurn(session, 'assistant', summary);
    return {
      status: 'needs_confirmation',
      mode: 'local',
      reply: summary,
      tool: 'submit_check_in',
      mutated: false,
      pendingAction: { tool: 'submit_check_in', title: routed.directCheckIn.title, summary, args: routed.directCheckIn.args }
    };
  }
  if ('customAction' in routed) {
    const summary = summarizePendingAction(ctx, routed.customAction.tool, routed.customAction.title, routed.customAction.args);
    session.hasPendingConfirm = true;
    recordTurn(session, 'assistant', summary);
    return {
      status: 'needs_confirmation',
      mode: 'local',
      reply: summary,
      tool: routed.customAction.tool,
      mutated: false,
      pendingAction: { tool: routed.customAction.tool, title: routed.customAction.title, summary, args: routed.customAction.args }
    };
  }
  if ('conversational' in routed) {
    recordTurn(session, 'assistant', routed.conversational);
    return { status: 'done', mode: 'local', reply: routed.conversational, mutated: false };
  }

  const tool = tools.get(routed.name);
  if (!tool) throw new ServiceError('NOT_FOUND', `Selected tool "${routed.name}" is not registered.`);
  if (tool.readOnly) {
    const data = await tool.run(routed.args);
    const reply = formatReadReply(tool.name, data);
    const card = tool.name === 'get_daily_briefing' ? buildBriefingCard(ctx) : undefined;
    recordTurn(session, 'assistant', reply);
    return { status: 'done', mode: 'local', reply, tool: tool.name, mutated: false, ...(card ? { card } : {}), data };
  }
  const summary = summarizePendingAction(ctx, tool.name, tool.title, routed.args);
  session.hasPendingConfirm = true;
  recordTurn(session, 'assistant', summary);
  return {
    status: 'needs_confirmation',
    mode: 'local',
    reply: summary,
    tool: tool.name,
    mutated: false,
    pendingAction: { tool: tool.name, title: tool.title, summary, args: routed.args }
  };
}
