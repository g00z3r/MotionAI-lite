// Developer C. VoiceOS tool layer.
// VoiceOS's agent does speech recognition, intent selection and argument filling (docs.voiceos.com/integrations).
// These handlers only: resolve spoken names/dates against StudentContext, call the existing typed services,
// trigger B's engine through previewScheduleChanges, and return narration data plus a VoiceOS glance card.
// No scheduling logic lives here.
import { z } from 'zod';
import type { ApplicationServices } from '../../../../shared/services';
import type { Assessment, Availability, Course, ScheduleChangeProposal, StudentContext, StudySession } from '../../../../shared/types';
import { buildMorningBriefing } from '../services';
import { syllabusTools } from './syllabusTools';

export class ToolError extends Error { constructor(public code: string, message: string) { super(message); } }

type Block = Record<string, unknown> & { type: string };
export type ToolPayload = Record<string, unknown>;
export interface ToolDefinition { name: string; title: string; description: string; readOnly: boolean; inputSchema: z.ZodRawShape; run: (args: unknown) => Promise<ToolPayload> }
function defineTool<S extends z.ZodRawShape>(def: { name: string; title: string; description: string; readOnly: boolean; inputSchema: S; handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolPayload> }): ToolDefinition {
  const schema = z.object(def.inputSchema);
  return { name: def.name, title: def.title, description: def.description, readOnly: def.readOnly, inputSchema: def.inputSchema, run: args => def.handler(schema.parse(args ?? {})) };
}

// ---------- formatting and resolution helpers ----------
export const WEEKDAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const GENERIC = new Set(['the','my','a','an','class','course','exam','test','assessment','grade','on','in','for','of']);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const compact = (s: string) => words(s).join('');
const cap = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, n - 1)}…`;
const pad = (n: number) => String(n).padStart(2, '0');
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
export function addDays(date: string, days: number) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
const weekdayOf = (date: string) => { const d = new Date(`${date}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };

function matchScore(query: string, labels: string[]): number {
  if (labels.some(l => compact(l) === compact(query))) return 3;
  const all = words(query); const meaningful = all.filter(w => !GENERIC.has(w)); const q = meaningful.length ? meaningful : all;
  if (!q.length) return 0;
  const labelWords = labels.flatMap(words);
  const close = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
  const hits = q.filter(w => labelWords.some(l => close(w, l))).length;
  return hits === q.length ? 2 : hits / q.length;
}
function pick<T>(items: T[], query: string, labels: (t: T) => string[], kind: string, describe: (t: T) => string): T {
  const scored = items.map(item => ({ item, score: matchScore(query, labels(item)) })).filter(x => x.score > 0);
  const best = Math.max(0, ...scored.map(x => x.score));
  const top = scored.filter(x => x.score === best);
  if (top.length === 1) return top[0].item;
  if (!top.length) throw new ToolError('NOT_FOUND', `No ${kind} matches "${query}". Options: ${items.map(describe).join('; ')}. Ask the student which one they mean.`);
  throw new ToolError('AMBIGUOUS', `"${query}" could mean more than one ${kind}: ${top.map(x => describe(x.item)).join('; ')}. Ask the student which one they mean.`);
}
export const resolveCourse = (ctx: StudentContext, query: string): Course =>
  pick(ctx.courses, query, c => [c.id, c.code, c.name], 'course', c => `${c.name} (${c.code})`);
export const resolveAssessment = (ctx: StudentContext, course: Course, query: string): Assessment =>
  pick(ctx.assessments.filter(a => a.courseId === course.id), query, a => [a.id, a.title], `${course.name} assessment`, a => `${a.title} (due ${a.dueDate})`);

export function resolveDate(ctx: StudentContext, value?: string): string {
  const v = (value ?? '').trim().toLowerCase();
  if (!v || v === 'today') return ctx.today;
  if (v === 'yesterday') return addDays(ctx.today, -1);
  if (v === 'tomorrow') return addDays(ctx.today, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))) return v;
  const dayMatch = v.match(/^(?:(this|next)\s+)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*$/);
  if (dayMatch) {
    const target = WEEKDAYS.findIndex(w => w.toLowerCase().startsWith(dayMatch[2])) + 1;
    const delta = (target - weekdayOf(ctx.today) + 7) % 7;
    return addDays(ctx.today, delta === 0 && dayMatch[1] === 'next' ? 7 : delta);
  }
  throw new ToolError('INVALID_DATE', `Use "today", "yesterday", "tomorrow", a weekday like "Thursday", or YYYY-MM-DD. The planner's today is ${ctx.today}.`);
}
export function localTimestamp(date: string, time: string, timeZone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
    const zone = fmt.formatToParts(new Date(`${date}T${time}:00Z`)).find(p => p.type === 'timeZoneName')?.value ?? 'GMT';
    const offset = zone === 'GMT' ? 'Z' : zone.replace(/^GMT/, '');
    if (offset === 'Z' || /^[+-]\d{2}:\d{2}$/.test(offset)) return `${date}T${time}:00${offset}`;
  } catch { /* fall through to UTC */ }
  return `${date}T${time}:00Z`;
}
export function parseTime(value: string): string {
  const m = value.trim().toLowerCase().replace(/\./g, '').match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)?$/);
  if (m) {
    let h = Number(m[1]); const min = Number(m[2] ?? 0);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    if (h <= 23 && min <= 59) return `${pad(h)}:${pad(min)}`;
  }
  throw new ToolError('INVALID_INPUT', `"${value}" is not a time. Use 24-hour HH:mm such as 17:30.`);
}
export function parseDays(value: string): number[] {
  const v = value.toLowerCase(); const days = new Set<number>();
  if (/every ?day|daily|all week|all days/.test(v)) [1,2,3,4,5,6,7].forEach(d => days.add(d));
  if (/\bweekdays?\b/.test(v)) [1,2,3,4,5].forEach(d => days.add(d));
  if (/\bweekends?\b/.test(v)) [6,7].forEach(d => days.add(d));
  WEEKDAYS.forEach((name, i) => { if (new RegExp(`\\b${name.slice(0, 3).toLowerCase()}`).test(v)) days.add(i + 1); });
  for (const n of v.match(/\b[1-7]\b/g) ?? []) days.add(Number(n));
  if (!days.size) throw new ToolError('INVALID_INPUT', `"${value}" names no weekday. Use day names such as "Thursday", "weekdays" or "weekends".`);
  return [...days].sort();
}
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
const windowId = (day: number, s: number, e: number) => `voice-${day}-${toTime(s).replace(':', '')}-${toTime(e).replace(':', '')}`;
function mergeDay(day: number, ranges: [number, number][]): Availability[] {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]); const out: [number, number][] = [];
  for (const r of sorted) { const last = out.at(-1); if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]); }
  return out.map(([s, e]) => ({ id: windowId(day, s, e), weekday: day, startTime: toTime(s), endTime: toTime(e) }));
}
/** Pure edit of the availability list; the result fully replaces the list via updateAvailability. */
export function editAvailability(list: Availability[], days: number[], action: 'set' | 'add' | 'remove' | 'clear', start?: string, end?: string): Availability[] {
  const s = start ? toMin(start) : 0; const e = end ? toMin(end) : 0;
  if (action !== 'clear' && (!start || !end || e <= s)) throw new ToolError('INVALID_INPUT', 'Give a start time earlier than the end time.');
  const untouched = list.filter(a => !days.includes(a.weekday));
  const edited = days.flatMap(day => {
    const current = list.filter(a => a.weekday === day).map(a => [toMin(a.startTime), toMin(a.endTime)] as [number, number]);
    if (action === 'clear') return [];
    if (action === 'set') return mergeDay(day, [[s, e]]);
    if (action === 'add') return mergeDay(day, [...current, [s, e]]);
    return mergeDay(day, current.flatMap(([ws, we]) => we <= s || ws >= e ? [[ws, we] as [number, number]] : [[ws, s] as [number, number], [e, we] as [number, number]]));
  });
  const next = [...untouched, ...edited].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
  if (next.length > 50) throw new ToolError('INVALID_INPUT', 'Availability is limited to 50 windows.');
  return next;
}

const courseName = (ctx: StudentContext, id: string) => ctx.courses.find(c => c.id === id)?.name ?? id;
const when = (s: StudySession, timezone='America/Toronto') => s.mode==='timed' ? `${s.date} ${new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s.start))}` : `${s.date} (flexible)`;
const sessionView = (ctx: StudentContext, s: StudySession) => ({ id: s.id, course: courseName(ctx, s.courseId), title: s.title, when: when(s,ctx.profile.timezone), durationMinutes: s.durationMinutes, status: s.status });
const dayWindows = (list: Availability[], day: number) => list.filter(a => a.weekday === day).map(a => `${a.startTime}–${a.endTime}`).join(', ') || 'unavailable';

// ---------- schedule feedback ----------
export interface ScheduleSummary { proposalId: string; severity: 'minor' | 'major'; status: 'pending' | 'applied'; needsApproval: boolean; stale: boolean; unscheduledMinutes: number; reason: string; changes: { course: string; session: string; from: string; to: string }[]; message: string }
export function describeProposal(ctx: StudentContext, p: ScheduleChangeProposal): ScheduleSummary {
  const changes = p.changes.map(c => { const s = (c.after ?? c.before)!; return { course: courseName(ctx, s.courseId), session: s.title, from: c.before ? when(c.before) : 'new', to: c.after ? when(c.after) : 'removed' }; });
  const stale = p.status === 'pending' && p.sourceRevision !== ctx.revision;
  const needsApproval = p.status === 'pending' && changes.length > 0;
  const list = changes.slice(0,3).map(c => `${c.course} "${c.session}" ${c.to === 'removed' ? 'is removed' : `moves from ${c.from} to ${c.to}`}`).join('; ');
  const shortfall = p.unscheduledMinutes ? ` ${p.unscheduledMinutes} minutes could not fit in your availability.` : '';
  const message = !changes.length ? `Your plan needs no session changes.${shortfall}`
    : p.status === 'applied' ? `I updated your calendar: ${list}${changes.length>3?"; plus "+(changes.length-3)+" more changes":""}.${shortfall}`
    : `I prepared a ${p.severity} schedule change: ${list}${changes.length>3?"; plus "+(changes.length-3)+" more changes":""}.${shortfall} Nothing moves until you approve it. Say "approve the schedule change" or review the suggestion beside the calendar in Motion.`;
  return { proposalId: p.id, severity: p.severity, status: p.status, needsApproval, stale, unscheduledMinutes: p.unscheduledMinutes, reason: p.reason, changes, message };
}
/** Trigger B's engine after relevant data changed. Minor proposals auto-apply (CONTRACTS); major ones wait for approval. */
export async function adapt(services: ApplicationServices, reason: string, before?: StudentContext): Promise<{ schedule: ScheduleSummary; ctx: StudentContext }> {
  // Edits can already persist a preview. Reuse only a new, current proposal from
  // this update; an old pending/applied proposal must never hide new work.
  const current = before ? await services.getStudentContext({}) : undefined;
  const latest = current?.proposals.at(-1);
  const produced = latest && latest.sourceRevision === current!.revision &&
    !before!.proposals.some(p => p.id === latest.id);
  const proposal = produced ? latest : await services.previewScheduleChanges({ reason: cap(reason, 500) });
  return settleProposal(services,proposal);
}
export async function settleProposal(services:ApplicationServices,initial:ScheduleChangeProposal):Promise<{schedule:ScheduleSummary;ctx:StudentContext}>{
  let proposal=initial;
  if (proposal.severity === 'minor' && proposal.status === 'pending') {
    try { proposal = await services.applyScheduleChanges({ proposalId: proposal.id, approved: false }); }
    catch (e) { if (codeOf(e) !== 'STALE_PROPOSAL') throw e; }
  }
  const ctx = await services.getStudentContext({});
  return { schedule: describeProposal(ctx, proposal), ctx };
}

// ---------- VoiceOS glance cards (docs.voiceos.com/integrations/reference/glance-blocks) ----------
const glance = (...blocks: (Block | null | undefined | false)[]) => ({ _voiceos_glance: { blocks: blocks.filter((b): b is Block => !!b).slice(0, 3) } });
const header = (title: string, trailing?: string, icon = 'calendar'): Block => ({ type: 'header', icon, title: cap(title, 60), ...(trailing ? { trailing: cap(trailing, 40) } : {}) });
const keyValue = (pairs: [string, string][]): Block | null => pairs.length ? { type: 'keyValue', pairs: pairs.slice(0, 5).map(([k, v]) => [cap(k, 32), cap(v || '—', 64)]) } : null;
const listBlock = (title: string, rows: { title: string; subtitle?: string; trailing?: string; icon?: string }[]): Block | null => rows.length ? { type: 'list', header: cap(title, 60), rows: rows.slice(0, 6).map(r => ({ title: cap(r.title, 60), ...(r.icon ? { icon: r.icon } : {}), ...(r.subtitle ? { subtitle: cap(r.subtitle, 72) } : {}), ...(r.trailing ? { trailing: cap(r.trailing, 24) } : {}) })) } : null;
const stats = (items: [string, string][]): Block => ({ type: 'stats', items: items.slice(0, 3).map(([label, value]) => ({ label: cap(label, 48), value: cap(value, 20) })) });
const scheduleBlock = (s: ScheduleSummary): Block | null => s.changes.length
  ? listBlock(s.status === 'applied' ? 'Calendar updated' : `Proposed (${s.severity}) · needs approval`, s.changes.map(c => ({ icon: 'calendar', title: `${c.course} · ${c.session}`, subtitle: `${c.from} → ${c.to}` })))
  : keyValue([['Schedule', 'No session changes needed']]);

// ---------- tools ----------
const DATE_NOTE = 'Dates are relative to the planner\'s simulated today (see planner_overview), not the real calendar date.';
const courseArg = z.string().min(1).max(100).describe('Course name, code or nickname as the student said it, e.g. "calc", "Calculus II", "MATH 201", "physics".');

export function createTools(services: ApplicationServices): ToolDefinition[] {
 let lastCourse:string|undefined,lastSemester:string|undefined;
 function remember(ctx:StudentContext,query?:string):Course {
  if(lastSemester!==ctx.semester.id){lastCourse=undefined;lastSemester=ctx.semester.id;}
  let course=query?resolveCourse(ctx,query):ctx.courses.find(c=>c.id===lastCourse);
  if(!course){const ids=[...new Set(ctx.sessions.filter(s=>s.status==='planned'&&s.date===ctx.today).map(s=>s.courseId))];if(ids.length===1)course=ctx.courses.find(c=>c.id===ids[0]);}
  if(!course)throw new ToolError('AMBIGUOUS',`Which course do you mean? Today's options: ${ctx.courses.map(c=>c.name).join(', ')}. Do not guess.`);
  lastCourse=course.id;return course;
 }
  return [
    ...syllabusTools(services),
    defineTool({
      name:'update_confidence',title:'Update subject confidence',readOnly:false,
      inputSchema:{course:courseArg,confidence:z.number().int().min(1).max(5).optional().describe('Explicit rating 1-5. If the student simply says struggling, use 2 (and narrate this); do not invent a study log.')},
      description:'Use when the student says they are struggling with a subject, finding it difficult, feeling lost or more confident. Update confidence without claiming they studied or missed a session. Resolve their existing course. Struggling defaults to 2/5; explicit ratings override it. Reuse the check-in proposal, never request a second preview.',
      async handler({course:query,confidence=2}){const ctx=await services.getStudentContext({});const course=remember(ctx,query);const result=await services.submitCheckIn({date:ctx.today,confidence:{[course.id]:confidence},note:`Confidence in ${course.name}: ${confidence}/5`,reports:[]});const {schedule}=await settleProposal(services,result.proposal);return {saved:{course:course.name,confidence},schedule,message:`I've recorded ${course.name} confidence as ${confidence}/5. ${schedule.message}`,...glance(header('Confidence updated',course.code),keyValue([['Confidence',`${confidence}/5`]]),scheduleBlock(schedule))};}
    }),
    defineTool({
      name:'evening_check_in',title:'Evening check-in',readOnly:false,
      inputSchema:{reports:z.array(z.object({course:courseArg,status:z.enum(['completed','missed']),actualMinutes:z.number().int().min(0).max(10080).optional(),sessionId:z.string().optional()})).max(30).optional(),confidence:z.array(z.object({course:courseArg,value:z.number().int().min(1).max(5)})).optional(),note:z.string().max(2000).optional()},
      description:'Start or continue a conversational evening check-in. With no reports, confidence or note, read today\'s actual planned sessions and recorded results and ask about the first unreported session; do not save anything. When the student answers, submit structured reports only for the sessions they actually described. Use known planned duration if they say completed, 0 for missed, and exact actualMinutes for shortened work. Ask only if multiple sessions match; never invent results for the rest. Returns a schedule proposal directly; do not call replan_schedule again.',
      async handler({reports,confidence,note}){
       const ctx=await services.getStudentContext({});const unreported=ctx.sessions.filter(s=>s.date===ctx.today&&s.status==='planned');
       if(!reports?.length&&!confidence?.length&&!note){
        const first=unreported[0];if(first)remember(ctx,courseName(ctx,first.courseId));
        return {sessions:unreported.map(s=>sessionView(ctx,s)),logged:ctx.logs.filter(l=>l.date===ctx.today),message:first?`How did ${courseName(ctx,first.courseId)} go today? You planned ${first.durationMinutes} minutes for ${first.title}. Did you finish, study less, or miss it?`:`You've reported all today's planned sessions. Is there a subject you are struggling with?`,...glance(header('Evening check-in',ctx.today),keyValue([['Unreported sessions',String(unreported.length)]]))};
       }
       const structured=(reports||[]).map(r=>{const course=remember(ctx,r.course);const candidates=unreported.filter(s=>s.courseId===course.id&&(!r.sessionId||s.id===r.sessionId));if(candidates.length!==1)throw new ToolError('AMBIGUOUS',`Choose the ${course.name} session: ${candidates.map(s=>`${s.id}: ${s.title} ${when(s)}`).join('; ')||'none unreported today'}`);return {sessionId:candidates[0].id,status:r.status,actualMinutes:r.status==='missed'?0:r.actualMinutes??candidates[0].durationMinutes};});
       const ratings=Object.fromEntries((confidence||[]).map(c=>[remember(ctx,c.course).id,c.value]));const result=await services.submitCheckIn({date:ctx.today,confidence:ratings,note:note||'Conversational evening check-in',reports:structured});
       const {schedule}=await settleProposal(services,result.proposal);return {checkIn:result.checkIn,reported:structured,schedule,message:`Saved your check-in: ${structured.map(r=>`${r.actualMinutes} minutes, ${r.status}`).join('; ')||'confidence updated'}. ${schedule.message}`,...glance(header('Check-in saved',ctx.today),scheduleBlock(schedule))};
      }
    }),
    defineTool({
      name: 'planner_overview', title: 'Planner overview', readOnly: true, inputSchema: {},
      description: `Read the student's Motion academic planner: today's date, courses with current/target grades and confidence, assessments and due dates, weekly study goals, availability, today's study sessions, commitments and pending schedule approvals. Use when the user asks how they are doing, what is coming up, what to study, about a course or deadline, or before acting when you need exact course or assessment names. ${DATE_NOTE}`,
      async handler() {
        const ctx = await services.getStudentContext({});
        const courses = ctx.courses.map(c => ({ id: c.id, code: c.code, name: c.name, currentGrade: c.currentGrade, targetGrade: c.targetGrade, confidence: c.confidence, difficulty: c.difficulty, weeklyGoalMinutes: ctx.goals.find(g => g.courseId === c.id)?.weeklyMinutes ?? null }));
        const pending = ctx.proposals.filter(p => p.status === 'pending' && p.sourceRevision === ctx.revision).map(p => describeProposal(ctx, p));
        const today = ctx.sessions.filter(s => s.date === ctx.today);
        const average = courses.length ? Math.round(courses.reduce((n, c) => n + c.currentGrade, 0) / courses.length) : 0;
        return {
          today: ctx.today, weekday: WEEKDAYS[weekdayOf(ctx.today) - 1], student: ctx.profile.name, timezone: ctx.profile.timezone, semester: { start: ctx.profile.semesterStart, end: ctx.profile.semesterEnd },
          courses,
          assessments: [...ctx.assessments].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(a => ({ course: courseName(ctx, a.courseId), title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent, gradePercent: a.gradePercent, upcoming: a.dueDate >= ctx.today })),
          todaySessions: today.map(s => sessionView(ctx, s)),
          availability: WEEKDAYS.map((day, i) => ({ day, windows: dayWindows(ctx.availability, i + 1) })),
          upcomingCommitments: ctx.commitments.filter(c => c.end.slice(0, 10) >= ctx.today).map(c => ({ title: c.title, start: c.start, end: c.end })),
          pendingApprovals: pending,
          ...glance(header('Motion planner', ctx.today),
            stats([['Planned today', `${today.filter(s => s.status === 'planned').reduce((n, s) => n + s.durationMinutes, 0)} min`], ['Average grade', `${average}%`], ['Pending approvals', String(pending.filter(p => p.needsApproval).length)]]),
            listBlock('Courses', ctx.courses.map(c => ({ title: c.name, subtitle: `${c.currentGrade}% now · target ${c.targetGrade}% · confidence ${c.confidence}/5`, trailing: c.code }))))
        };
      }
    }),
    defineTool({
      name: 'get_schedule', title: 'Get schedule', readOnly: true,
      inputSchema: { start: z.string().max(20).optional().describe('"today", "tomorrow" or YYYY-MM-DD. Defaults to today.'), end: z.string().max(20).optional().describe('"today", "tomorrow" or YYYY-MM-DD. Defaults to six days after start.') },
      description: `Read study sessions, assessment deadlines and commitments in a date range from the Motion calendar. Use when the user asks what is on their schedule or calendar, what they have this week, tomorrow, or on a date. ${DATE_NOTE}`,
      async handler({ start, end }) {
        const ctx = await services.getStudentContext({});
        const from = resolveDate(ctx, start); const to = end ? resolveDate(ctx, end) : addDays(from, 6);
        if (to < from) throw new ToolError('INVALID_INPUT', 'The end date must not be before the start date.');
        const schedule = await services.getSchedule({ start: from, end: to });
        const sessions = [...schedule.sessions].sort((a, b) => when(a).localeCompare(when(b))).map(s => sessionView(ctx, s));
        const deadlines = schedule.assessments.map(a => ({ course: courseName(ctx, a.courseId), title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent }));
        return {
          start: from, end: to, sessions, deadlines, commitments: schedule.commitments.map(c => ({ title: c.title, start: c.start, end: c.end })),
          ...glance(header('Motion schedule', `${from} → ${to}`),
            listBlock(`${sessions.length} sessions · ${deadlines.length} deadlines`, [...deadlines.map(d => ({ icon: 'star', title: `${d.course} · ${d.title}`, subtitle: `Due ${d.dueDate} · ${d.weightPercent}%` })), ...sessions.map(s => ({ icon: 'clock', title: `${s.course} · ${s.title}`, subtitle: `${s.when} · ${s.durationMinutes} min`, trailing: s.status }))]) ?? keyValue([['Schedule', 'Nothing planned in this range']]))
        };
      }
    }),
    defineTool({
      name: 'get_daily_briefing', title: 'Daily briefing', readOnly: true, inputSchema: {},
      description: 'Read today\'s Motion morning briefing: what to study today, upcoming deadlines, top course priorities and why, unfinished or missed work from earlier days, upcoming commitments, and recommended study allocations. Use when the user asks for their morning briefing, what to study today, what to prioritize, or their plan for today.',
      async handler() {
        const ctx = await services.getStudentContext({});
        const briefing = await services.getDailyBriefing({ date: ctx.today });
        const details = buildMorningBriefing(ctx, ctx.today);
        const sessions = ctx.sessions.filter(s => s.date === ctx.today).map(s => sessionView(ctx, s));
        return {
          briefing,
          today: ctx.today,
          priorities: details.priorities,
          upcomingAssessments: details.upcomingAssessments,
          unfinishedWork: details.unfinishedWork,
          upcomingCommitments: details.upcomingCommitments,
          sessions,
          message: briefing.text,
          ...glance(
            header('Morning briefing', ctx.today, 'sun'),
            stats([['Planned', `${briefing.plannedMinutes} min`], ['Logged', `${briefing.completedMinutes} min`], ['Deadlines', String(details.upcomingAssessments.length)]]),
            listBlock('Priorities & sessions', [
              ...details.priorities.map(p => ({ icon: 'star', title: `Priority: ${p.course}`, subtitle: p.reason })),
              ...sessions.map(s => ({ icon: 'clock', title: `${s.course} · ${s.title}`, subtitle: `${s.when} · ${s.durationMinutes} min`, trailing: s.status }))
            ])
          )
        };
      }
    }),
    defineTool({
      name: 'get_progress', title: 'Academic progress', readOnly: true, inputSchema: {},
      description: 'Read overall academic progress: study minutes logged, sessions completed, remaining planned minutes, average grade and each course\'s grade versus target. Use when the user asks how they are doing overall, about progress, study totals or grades.',
      async handler() {
        const [progress, ctx] = await Promise.all([services.getAcademicProgress({}), services.getStudentContext({})]);
        const courses = ctx.courses.map(c => ({ name: c.name, currentGrade: c.currentGrade, targetGrade: c.targetGrade, gap: c.targetGrade - c.currentGrade, confidence: c.confidence }));
        return { progress, courses, ...glance(header('Motion progress', undefined, 'chart'), stats([['Logged', `${progress.completedMinutes} min`], ['Sessions done', String(progress.completedSessions)], ['Average grade', `${progress.averageGrade}%`]]), listBlock('Grade vs target', courses.map(c => ({ title: c.name, subtitle: `${c.currentGrade}% now · target ${c.targetGrade}%`, trailing: c.gap > 0 ? `${c.gap} pts to go` : 'on target' })))) };
      }
    }),
    defineTool({
      name: 'record_grade', title: 'Record grade', readOnly: false,
      inputSchema: { course: courseArg, assessment: z.string().min(1).max(100).describe('Assessment as the student said it, e.g. "midterm", "quiz 1", "final exam".'), gradePercent: z.number().min(0).max(100).describe('Grade as a percentage 0-100. Convert fractions like 42/50 to 84.') },
      description: 'Save a grade the student received on a quiz, midterm, exam or other assessment, then re-plan study time. Use when the user says they got, scored or received a mark or grade, e.g. "I got 85 on my calculus midterm".',
      async handler({ course: courseQuery, assessment: assessmentQuery, gradePercent }) {
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery); const assessment = resolveAssessment(before, course, assessmentQuery);
        await services.recordGrade({ assessmentId: assessment.id, gradePercent });
        const { schedule, ctx } = await adapt(services, `Grade recorded: ${course.name} ${assessment.title} ${gradePercent}%`, before);
        const updated = ctx.courses.find(c => c.id === course.id)!;
        return {
          saved: { course: course.name, assessment: assessment.title, dueDate: assessment.dueDate, gradePercent, courseGrade: updated.currentGrade, targetGrade: updated.targetGrade },
          schedule, message: `Saved ${gradePercent}% for ${course.name} ${assessment.title}. The course grade is now ${updated.currentGrade}% against a ${updated.targetGrade}% target. ${schedule.message}`,
          ...glance(header('Grade recorded', course.code, 'check'), keyValue([['Assessment', assessment.title], ['Grade', `${gradePercent}%`], ['Course grade', `${updated.currentGrade}% (target ${updated.targetGrade}%)`]]), scheduleBlock(schedule))
        };
      }
    }),
    defineTool({
      name: 'update_goal', title: 'Update academic goal', readOnly: false,
      inputSchema: { course: courseArg, targetGrade: z.number().min(0).max(100).optional().describe('New target grade percentage 0-100.'), weeklyMinutes: z.number().int().min(0).max(10080).optional().describe('New weekly study goal in minutes, e.g. 5 hours = 300.') },
      description: 'Change a course goal: the target grade and/or weekly study minutes, then re-plan study time. Use when the user says they want or aim to get a grade in a course, or wants to study a course more or less each week.',
      async handler({ course: courseQuery, targetGrade, weeklyMinutes }) {
        if (targetGrade === undefined && weeklyMinutes === undefined) throw new ToolError('INVALID_INPUT', 'Give a target grade, weekly minutes, or both.');
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery);
        const goal = before.goals.find(g => g.courseId === course.id);
        if (!goal) throw new ToolError('NOT_FOUND', `${course.name} has no goal to update yet.`);
        const saved = await services.updateAcademicGoal({ goalId: goal.id, targetGrade: targetGrade ?? goal.targetGrade, weeklyMinutes: weeklyMinutes ?? goal.weeklyMinutes });
        const { schedule } = await adapt(services, `Goal updated: ${course.name} target ${saved.targetGrade}%, ${saved.weeklyMinutes} min/week`, before);
        return {
          saved: { course: course.name, targetGrade: saved.targetGrade, weeklyMinutes: saved.weeklyMinutes, previous: { targetGrade: goal.targetGrade, weeklyMinutes: goal.weeklyMinutes } },
          schedule, message: `${course.name} goal is now ${saved.targetGrade}% with ${saved.weeklyMinutes} study minutes a week. ${schedule.message}`,
          ...glance(header('Goal updated', course.code, 'star'), keyValue([['Target grade', `${goal.targetGrade}% → ${saved.targetGrade}%`], ['Weekly study', `${goal.weeklyMinutes} → ${saved.weeklyMinutes} min`]]), scheduleBlock(schedule))
        };
      }
    }),
    defineTool({
      name: 'log_study', title: 'Log study session', readOnly: false,
      inputSchema: {
        course: courseArg.optional(),
        status: z.enum(['completed', 'missed']).describe('"completed" if they studied, "missed" if they skipped it.'),
        actualMinutes: z.number().int().min(0).max(10080).optional().describe('Minutes actually studied. Omit to use the planned length. Ignored for missed sessions.'),
        confidence: z.number().int().min(1).max(5).optional().describe('How confident they now feel in the course, 1 (lost) to 5 (very confident).'),
        date: z.string().max(20).optional().describe('"today", "yesterday" or YYYY-MM-DD. Omit for the most recent unlogged session.')
      },
      description: `Record whether the student did a planned study session for a course, how long they studied and how confident they feel. Missed or shortened sessions trigger re-planning. Use when the user says they studied, finished, skipped or missed studying a course, e.g. "I skipped calculus today" or "I did 30 minutes of physics". ${DATE_NOTE}`,
      async handler({ course: courseQuery, status, actualMinutes, confidence, date }) {
        const before = await services.getStudentContext({});
        const course = remember(before, courseQuery);
        const day = date ? resolveDate(before, date) : undefined;
        if (day && day > before.today) throw new ToolError('FUTURE_SESSION', `${day} is after the planner's today (${before.today}); only past or current sessions can be logged.`);
        const startKey = (s: StudySession) => s.mode === 'timed' ? s.start : '~';
        const session = before.sessions.filter(s => s.courseId === course.id && s.status === 'planned' && s.date <= before.today && (!day || s.date === day))
          .sort((a, b) => b.date.localeCompare(a.date) || startKey(a).localeCompare(startKey(b)))[0];
        if (!session) throw new ToolError('NOT_FOUND', `There is no unlogged ${course.name} session ${day ? `on ${day}` : `on or before ${before.today}`}. It may already be logged or scheduled later.`);
        const minutes = status === 'missed' ? 0 : actualMinutes ?? session.durationMinutes;
        await services.logStudySession({ sessionId: session.id, status, actualMinutes: minutes, ...(confidence !== undefined ? { confidence } : {}) });
        const adapted = await adapt(services, `Study adherence: ${course.name} ${session.date} ${status === 'missed' ? 'missed' : `${minutes} of ${session.durationMinutes} min`}`, before);
        const logged = { course: course.name, session: session.title, date: session.date, status, actualMinutes: minutes, plannedMinutes: session.durationMinutes, ...(confidence !== undefined ? { confidence } : {}) };
        const base = status === 'missed' ? `Logged ${course.name} on ${session.date} as missed.` : `Logged ${minutes} minutes of ${course.name} on ${session.date}.`;
        return {
          logged, ...(adapted ? { schedule: adapted.schedule } : {}),
          message: `${base}${confidence !== undefined ? ` Confidence set to ${confidence}/5.` : ''} ${adapted ? adapted.schedule.message : 'Your plan stays on track.'}`,
          ...glance(header(status === 'missed' ? 'Session missed' : 'Study logged', course.code, status === 'missed' ? 'x' : 'check'), keyValue([['Session', `${session.title} · ${session.date}`], ['Studied', `${minutes} of ${session.durationMinutes} min`], ...(confidence !== undefined ? [['Confidence', `${confidence}/5`] as [string, string]] : [])]), adapted && scheduleBlock(adapted.schedule))
        };
      }
    }),
    defineTool({
      name: 'set_availability', title: 'Change availability', readOnly: false,
      inputSchema: {
        days: z.string().min(1).max(100).describe('Weekday(s): e.g. "Thursday", "Mon and Wed", "weekdays", "weekends", "every day".'),
        action: z.enum(['set', 'add', 'remove', 'clear']).describe('"set" replaces those days\' study hours with startTime-endTime; "add" adds a free window; "remove" blocks out startTime-endTime (busy); "clear" makes the days fully unavailable.'),
        startTime: z.string().max(10).optional().describe('Start time, 24-hour HH:mm preferred (e.g. 17:00). Required except for clear.'),
        endTime: z.string().max(10).optional().describe('End time, 24-hour HH:mm preferred (e.g. 20:00). Required except for clear.')
      },
      description: 'Change the weekly hours when the student is free to study, then re-plan study time. Use when the user says they are busy, unavailable, free or available at certain times or days, e.g. "I\'m busy Thursdays after 5" or "I can study weekends 10 to 2".',
      async handler({ days: daysText, action, startTime, endTime }) {
        const before = await services.getStudentContext({});
        const days = parseDays(daysText);
        const start = startTime ? parseTime(startTime) : undefined; const end = endTime ? parseTime(endTime) : undefined;
        const next = editAvailability(before.availability, days, action, start, end);
        await services.updateAvailability({ availability: next });
        const label = days.map(d => WEEKDAYS[d - 1]).join(', ');
        const { schedule } = await adapt(services, `Availability changed: ${action} ${label}${start ? ` ${start}-${end}` : ''}`, before);
        const changed = days.map(d => ({ day: WEEKDAYS[d - 1], before: dayWindows(before.availability, d), after: dayWindows(next, d) }));
        return {
          availability: changed, schedule,
          message: `Availability updated: ${changed.map(c => `${c.day} ${c.after}`).join('; ')}. ${schedule.message}`,
          ...glance(header('Availability updated', undefined, 'clock'), keyValue(changed.map(c => [c.day, c.after] as [string, string])), scheduleBlock(schedule))
        };
      }
    }),
    defineTool({
      name: 'approve_schedule_change', title: 'Approve schedule change', readOnly: false,
      inputSchema: { proposalId: z.string().min(1).max(200).optional().describe('Proposal id from an earlier result. Omit to approve the latest pending change.') },
      description: 'Apply a pending schedule change proposal to the student\'s Motion calendar. Use only when the user explicitly approves, e.g. "approve it", "yes, apply the new schedule", "go ahead with the changes".',
      async handler({ proposalId }) {
        const ctx = await services.getStudentContext({});
        const target = proposalId ? ctx.proposals.find(p => p.id === proposalId) : [...ctx.proposals].reverse().find(p => p.status === 'pending');
        if (!target) throw new ToolError('NOT_FOUND', proposalId ? 'That schedule proposal was not found.' : 'There is no pending schedule change to approve.');
        try {
          const applied = await services.applyScheduleChanges({ proposalId: target.id, approved: true });
          const schedule = describeProposal(await services.getStudentContext({}), applied);
          return { applied: true, schedule, message: schedule.changes.length ? `${schedule.message} Motion's calendar now shows the new plan.` : 'Approved. There were no session changes to apply.', ...glance(header('Schedule approved', undefined, 'check'), scheduleBlock(schedule)) };
        } catch (e) {
          if (codeOf(e) !== 'STALE_PROPOSAL') throw e;
          const { schedule } = await adapt(services, target.reason.startsWith('Refreshed: ') ? target.reason : `Refreshed: ${target.reason}`);
          return { applied: schedule.status === 'applied', regenerated: true, schedule, message: `Your plan changed after that proposal was made, so I generated a fresh one. ${schedule.message}${schedule.needsApproval ? ' Confirm again to apply it.' : ''}`, ...glance(header('Proposal refreshed', undefined, 'calendar'), scheduleBlock(schedule)) };
        }
      }
    }),
    defineTool({
      name: 'add_commitment', title: 'Add commitment', readOnly: false,
      inputSchema: {
        title: z.string().trim().min(1).max(200).describe('Commitment title, e.g. "Dentist appointment", "Work shift", "Lab meeting".'),
        date: z.string().max(30).optional().describe('"today", "tomorrow", a weekday like "Thursday" or "next Monday", or YYYY-MM-DD. Defaults to today.'),
        startTime: z.string().min(1).max(15).describe('Start time, e.g. "14:00", "2pm", "5:30 pm".'),
        endTime: z.string().max(15).optional().describe('End time, e.g. "15:30", "3:30 pm". Omit if durationMinutes is given.'),
        durationMinutes: z.number().int().min(5).max(1440).optional().describe('Length in minutes if endTime is not given, e.g. 60 for one hour.')
      },
      description: `Add a fixed non-study commitment (work shift, appointment, meeting, club event) to the student's Motion calendar, then re-plan study time around it. Use when the user mentions a specific one-off event or commitment at a date and time, e.g. "I have a dentist appointment tomorrow from 2 to 3 pm" or "Add a work shift Thursday 5pm for 2 hours". ${DATE_NOTE}`,
      async handler({ title, date, startTime, endTime, durationMinutes }) {
        const before = await services.getStudentContext({});
        const tz = before.profile.timezone || 'America/Toronto';
        const startDate = resolveDate(before, date);
        const startClock = parseTime(startTime);
        let endDate = startDate;
        let endClock: string;
        if (endTime && endTime.trim()) {
          endClock = parseTime(endTime);
          if (toMin(endClock) <= toMin(startClock)) throw new ToolError('INVALID_INPUT', 'End time must be later than start time.');
        } else if (durationMinutes !== undefined) {
          const total = toMin(startClock) + durationMinutes;
          endDate = addDays(startDate, Math.floor(total / 1440));
          endClock = toTime(total % 1440);
        } else {
          throw new ToolError('INVALID_INPUT', 'Give an end time or a duration in minutes.');
        }
        const start = localTimestamp(startDate, startClock, tz);
        const end = localTimestamp(endDate, endClock, tz);
        const saved = await services.addCommitment({ title, start, end });
        const { schedule } = await adapt(services, `Commitment added: ${saved.title} (${startDate} ${startClock}-${endClock})`, before);
        return {
          saved: { id: saved.id, title: saved.title, date: startDate, startTime: startClock, endTime: endClock, start: saved.start, end: saved.end },
          schedule,
          message: `Added "${saved.title}" on ${startDate} from ${startClock} to ${endClock}. ${schedule.message}`,
          ...glance(header('Commitment added', startDate, 'calendar'), keyValue([['Event', saved.title], ['Time', `${startClock}–${endClock}`]]), scheduleBlock(schedule))
        };
      }
    }),
    defineTool({
      name: 'replan_schedule', title: 'Re-plan schedule', readOnly: false,
      inputSchema: { reason: z.string().min(1).max(300).describe('Why the student wants a new plan, in their words, e.g. "fell behind in physics".') },
      description: 'Ask Motion\'s scheduling engine to propose an updated study plan. Nothing moves until approved (minor tweaks may apply automatically). Use when the user asks to reschedule, re-plan, rebalance or catch up on their study plan.',
      async handler({ reason }) {
        const { schedule } = await adapt(services, `Voice request: ${reason}`);
        return { schedule, message: schedule.message, ...glance(header('Motion re-plan', schedule.severity), scheduleBlock(schedule)) };
      }
    })
  ];
}
