import type { ApplicationServices, ServiceInput, ServiceName, ServiceOutput } from '../shared/services';
export async function callService<K extends ServiceName>(name: K, input: ServiceInput<K>): Promise<ServiceOutput<K>> {
  const response = await fetch(`/api/services/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok) throw new Error(`${result.error?.code || 'REQUEST_FAILED'}: ${result.error?.message || response.statusText}`);
  return result.data;
}
// Typed service object shared by frontend and voice adapter. Implementations stay server-side.
export const services: ApplicationServices = {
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
