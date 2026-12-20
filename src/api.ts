import type { ApplicationServices, ServiceInput, ServiceName, ServiceOutput } from '../shared/services';
import { apiVersion, apiVersionHeader } from '../shared/runtime';
let activeSemester = "";
export function setActiveSemester(id:string){activeSemester=id;}
export async function callService<K extends ServiceName>(name: K, input: ServiceInput<K>, signal?:AbortSignal): Promise<ServiceOutput<K>> {
  const response = await fetch(`/api/services/${name}`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', [apiVersionHeader]:apiVersion, ...(activeSemester ? {'X-Semester-Id':activeSemester}: {}) }, body: JSON.stringify(input) });
  if (response.headers.get(apiVersionHeader) !== apiVersion || response.status === 409) {
    throw new Error('The MotionAI page and API are running different versions. Stop the old server, start MotionAI from this checkout, and reload the page.');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(`${result.error?.code || 'REQUEST_FAILED'}: ${result.error?.message || response.statusText}`);
  return result.data;
}
export const services: ApplicationServices = {
  commitSemesterOnboarding:input=>callService('commitSemesterOnboarding',input),
  extractTimetable:input=>callService('extractTimetable',input),
  previewTimetable:input=>callService('previewTimetable',input),
  confirmTimetable:input=>callService('confirmTimetable',input),
  inspectDocument:input=>callService('inspectDocument',input),
  saveAssessmentGroup:input=>callService('saveAssessmentGroup',input),reportFlexibleAssessment:input=>callService('reportFlexibleAssessment',input),saveTeachingException:input=>callService('saveTeachingException',input),
  confirmSyllabus:i=>callService('confirmSyllabus',i),saveAcademicActivity:i=>callService('saveAcademicActivity',i),editAcademicActivity:i=>callService('editAcademicActivity',i),attendAcademicOpportunity:i=>callService('attendAcademicOpportunity',i),
  editCommitment:input=>callService('editCommitment',input),removeCommitment:input=>callService('removeCommitment',input),
  simulateScheduleChanges:input=>callService('simulateScheduleChanges',input),
  addCommitment: input=>callService("addCommitment",input),
  updateSemester: i=>callService("updateSemester",i), listSemesters: i=>callService("listSemesters",i), createSemester: i=>callService("createSemester",i),selectSemester: i=>callService("selectSemester",i),saveCourse:i=>callService("saveCourse",i),saveAssessment:i=>callService("saveAssessment",i),saveDocument:i=>callService("saveDocument",i),removeDocument:i=>callService("removeDocument",i),
  getWorkloadOutlook:input=>callService('getWorkloadOutlook',input),
  saveWorkload:input=>callService('saveWorkload',input),
  getStudentContext: input => callService('getStudentContext',input),
  updateStudentProfile: input => callService('updateStudentProfile',input),
  importSyllabus: input => callService('importSyllabus',input),
  generateSemesterPlan: input => callService('generateSemesterPlan',input),
  getSchedule: input => callService('getSchedule',input),
  reportAssessmentWork:input=>callService('reportAssessmentWork',input),
  logStudySession: input => callService('logStudySession',input),
  submitCheckIn: input => callService('submitCheckIn',input),
  saveStudyPreferences:input=>callService('saveStudyPreferences',input),
  updateAvailability: input => callService('updateAvailability',input),
  recordGrade: input => callService('recordGrade',input),
  updateAcademicGoal: input => callService('updateAcademicGoal',input),
  previewScheduleChanges: input => callService('previewScheduleChanges',input),
  previewCommitmentChange: input => callService('previewCommitmentChange',input),
  discardScheduleProposal: input => callService('discardScheduleProposal',input),
  refreshScheduleProposal: input => callService('refreshScheduleProposal',input),
  applyScheduleChanges: input => callService('applyScheduleChanges',input),
  getDailyBriefing: input => callService('getDailyBriefing',input),
  getAcademicProgress: input => callService('getAcademicProgress',input),
  setSimulatedClock: input => callService('setSimulatedClock', input),
  createStudyBlock: input => callService('createStudyBlock', input),
  updateStudyBlock: input => callService('updateStudyBlock', input),
  deleteStudyBlock: input => callService('deleteStudyBlock', input),
  getBlockRecommendations: input => callService('getBlockRecommendations', input),
  getLearningGuidance: input => callService('getLearningGuidance', input),
  respondToLearning: input => callService('respondToLearning', input)
};
