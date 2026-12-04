import { z } from 'zod';
import type { StudyReport } from '../../../../shared/types';
import { type ScheduleSummary } from './actions';
export const voiceCommandInput = z.union([
  z.object({ text: z.string().trim().min(1).max(2000), requestId:z.string().min(1).max(100).optional(), attachment:z.object({filename:z.string().min(1).max(200),base64:z.string().max(14000000).regex(/^[A-Za-z0-9+/=\r\n]+$/)}).optional(), sessionId: z.string().min(1).max(100).optional(), conversationId: z.string().min(1).max(100).optional(), semesterId: z.string().min(1).max(100).optional() }),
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
  mode: 'local';
  reply: string;
  tool?: string;
  mutated: boolean;
  pendingAction?: PendingVoiceAction;
  schedule?: ScheduleSummary;
  card?: AssistantCard;
  data?: Record<string, unknown>;
}

// ---------- Per-session conversation memory ----------
export interface CheckInQueueItem { sessionId: string; courseId: string; courseName: string; title: string; plannedMinutes: number }
export interface ExtraAction { tool: 'add_commitment' | 'set_availability'; args: Record<string, unknown>; summary: string }
export interface CheckInDraft {
  date: string;
  queue: CheckInQueueItem[];
  index: number;
  stage: 'sessions' | 'wrapup';
  reports: StudyReport[];
  confidence: Record<string, number>;
  notes: string[];
  extraActions: ExtraAction[];
}
export interface PersonalTimeDraft {
  title: string;
  date: string;
  postponeDay?: boolean;
  reasonHint?: string;
}
export interface SessionState {
  aiTask?: { service: string; args: Record<string, unknown>; revision: number; waiting?:string;choices?:{field:string;ids:string[]} };
  aiSuspended?: NonNullable<SessionState['aiTask']>[];
  syllabusReview?:{preview:import('../../../../shared/types').SyllabusResult;source:{filename:string;base64:string};courseId?:string};
  academicSuggestion?:{activityId:string;date:string;revision:number;expires:number};
  academicEdit?:{id:string;scope?:'one'|'future'|'all';date:string;patch:import('../../../../shared/types').ActivityPatch};
  classCancellation?: { text:string; date?:string; revision:number };
  academicCreate?:{kind:import('../../../../shared/types').ActivityKind;courseId?:string;weekdays?:number[];startTime?:string;endTime?:string;date?:string};
  lastVacatedSlot?:{start:string;end:string};
  studyMove?:{ids:string[];start:string;end:string};
  pendingMove?:{id:string;revision:number;expires:number};
  reviewedProposal?:{id:string;revision:number;expires:number};
  importReview?:{text:string;filename:string};
  simulation?:{text:string;ids:string[]};
  agenda?:string[];
  receipts?:{id:string;hash?:string;response:AssistantResponse}[];
  attachment?:{filename:string;base64:string};
  task?: {service:string;args:Record<string,unknown>;waiting?:string;kind?:string;revision?:number; pendingHour?:{field:'startTime'|'endTime';hour:number}};
  suspended?: SessionState['task'][];
  selection?: {ids:string[];index?:number;operation:'cancel'|'edit';text:string;revision?:number;reviewRequested?:boolean};
  goalDialogue?: {courseId?:string;stage:'subject'|'problem'|'alternative'|'weekendTime'|'weekendCourse'};
  lastGoalId?:string;
  lastCourseId?: string;
  undo?: {before:import('../../../../shared/types').StudentContext;after:import('../../../../shared/types').StudentContext;expires:number};
  reviewRequested?: boolean;
  touched?: number;
  pending?: { action: PendingVoiceAction; revision: number; expires: number };
  semesterId: string;
  clockKey?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  checkIn?: CheckInDraft;
  checkInPaused?:boolean;
  personalTime?: PersonalTimeDraft;
  awaitingFinishMinutes?: boolean;
  awaitingBehindCourse?: boolean;
  lastCommitmentId?: string;
  hasPendingConfirm?: boolean;
}
const sessions = new Map<string, SessionState>();

export function getSession(sessionId: string | undefined, semesterId: string): SessionState {
  const key = sessionId || 'default';
  for (const [id, value] of sessions) if (Date.now() - (value.touched || 0) > 30 * 60_000) sessions.delete(id);
  const existing = sessions.get(key);
  if (existing) existing.touched = Date.now();
  if (existing && existing.semesterId === semesterId) return existing;
  const fresh: SessionState = { semesterId, messages: [] };
  if (sessions.size >= 100) sessions.delete(sessions.keys().next().value!);
  fresh.touched = Date.now();
  sessions.set(key, fresh);
  return fresh;
}
export function recordTurn(session: SessionState, role: 'user' | 'assistant', content: string) {
  session.messages.push({ role, content });
  if (session.messages.length > 20) session.messages.splice(0, session.messages.length - 20);
}
export function clearVoiceSession(sessionId = 'default') { sessions.delete(sessionId); }
export function rememberReceipt(session:SessionState,id:string,hash:string|undefined,response:AssistantResponse){
 session.receipts=[...(session.receipts||[]).filter(r=>r.id!==id),{id,hash,response:structuredClone(response)}].slice(-10);
}

