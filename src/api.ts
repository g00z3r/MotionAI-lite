import type { ApplicationServices, ServiceInput, ServiceName, ServiceOutput } from '../shared/services';
import type { AcademicTime } from '../shared/types';
let activeSemester = "";
let activeClock = '';
export function setActiveSemester(id:string, clock?:string){activeSemester=id;if(clock!==undefined)activeClock=clock;}
const headers = () => ({ 'Content-Type': 'application/json', ...(activeSemester ? {'X-Semester-Id':activeSemester}: {}), ...(activeClock ? {'X-Academic-Clock':activeClock}: {}) });
export async function setAcademicClock(input: {mode:'real'} | {mode:'simulation';date?:string;time?:string}): Promise<AcademicTime> {
  const response = await fetch('/api/dev/clock', {method:'POST', headers:headers(), body:JSON.stringify(input)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || response.statusText);
  return result.data;
}
export async function callService<K extends ServiceName>(name: K, input: ServiceInput<K>, signal?:AbortSignal): Promise<ServiceOutput<K>> {
  const response = await fetch(`/api/services/${name}`, { method: 'POST', signal, headers: headers(), body: JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok) throw new Error(`${result.error?.code || 'REQUEST_FAILED'}: ${result.error?.message || response.statusText}`);
  return result.data;
}
export type VoiceAssistantCard =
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
export interface VoiceCommandResult {
  data?:Record<string,unknown>;
  status: 'done' | 'needs_confirmation';
  mode: 'local';
  reply: string;
  tool?: string;
  mutated: boolean;
  pendingAction?: { tool: string; title: string; summary: string; args: Record<string, unknown> };
  schedule?: { proposalId: string; severity: 'minor' | 'major'; status: 'pending' | 'applied'; needsApproval: boolean; message: string; changes: { course: string; session: string; from: string; to: string }[] };
  card?: VoiceAssistantCard;
}
export async function sendVoiceCommand(input: { text: string; requestId?:string; attachment?:{filename:string;base64:string}; sessionId?: string } | { confirm: { tool: string; args: Record<string, unknown> }; sessionId?: string }, signal?:AbortSignal): Promise<VoiceCommandResult> {
  const response = await fetch('/api/voice/command', { method: 'POST', signal, headers: headers(), body: JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || response.statusText);
  return result.data;
}
// Typed service object shared by frontend and voice adapter. Implementations stay server-side.
export const services: ApplicationServices = {
  inspectDocument:input=>callService('inspectDocument',input),
  confirmSyllabus:i=>callService('confirmSyllabus',i),saveAcademicActivity:i=>callService('saveAcademicActivity',i),editAcademicActivity:i=>callService('editAcademicActivity',i),attendAcademicOpportunity:i=>callService('attendAcademicOpportunity',i),
  editCommitment:input=>callService('editCommitment',input),removeCommitment:input=>callService('removeCommitment',input),
  getConversation:async()=>{throw new Error('Server-only service');},saveConversation:async()=>{throw new Error('Server-only service');},undoAcademicEdit:async()=>{throw new Error('Server-only service');},
  simulateScheduleChanges:input=>callService('simulateScheduleChanges',input),
  addCommitment: input=>callService("addCommitment",input),
  updateSemester: i=>callService("updateSemester",i), listSemesters: i=>callService("listSemesters",i), createSemester: i=>callService("createSemester",i),selectSemester: i=>callService("selectSemester",i),saveCourse:i=>callService("saveCourse",i),saveAssessment:i=>callService("saveAssessment",i),saveDocument:i=>callService("saveDocument",i),removeDocument:i=>callService("removeDocument",i),
  getStudentContext: input => callService('getStudentContext',input),
  updateStudentProfile: input => callService('updateStudentProfile',input),
  importSyllabus: input => callService('importSyllabus',input),
  generateSemesterPlan: input => callService('generateSemesterPlan',input),
  getSchedule: input => callService('getSchedule',input),
  logStudySession: input => callService('logStudySession',input),
  submitCheckIn: input => callService('submitCheckIn',input),
  updateAvailability: input => callService('updateAvailability',input),
  recordGrade: input => callService('recordGrade',input),
  updateAcademicGoal: input => callService('updateAcademicGoal',input),
  previewScheduleChanges: input => callService('previewScheduleChanges',input),
  applyScheduleChanges: input => callService('applyScheduleChanges',input),
  getDailyBriefing: input => callService('getDailyBriefing',input),
  getAcademicProgress: input => callService('getAcademicProgress',input)
};
