// Developer C. Node-side ApplicationServices client for the VoiceOS MCP process.
// The MCP server never opens the database: the running Express API stays the single writer.
// Tracks X-Semester-Id from getStudentContext/selectSemester per CONTRACTS.md so writes stay scoped to the active semester.
import type { ApplicationServices, ServiceInput, ServiceName, ServiceOutput } from '../../../../shared/services';

export class ApiError extends Error { constructor(public code: string, message: string) { super(message); } }

export function createHttpServices(baseUrl = process.env.MOTION_API_URL || 'http://127.0.0.1:3001'): ApplicationServices {
  const base = baseUrl.replace(/\/+$/, '');
  let activeSemester = '';

  async function call<K extends ServiceName>(name: K, input: ServiceInput<K>): Promise<ServiceOutput<K>> {
    const sendSemester = activeSemester && name !== 'getStudentContext' && name !== 'listSemesters';
    let response: Response;
    try {
      response = await fetch(`${base}/api/services/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(sendSemester ? { 'X-Semester-Id': activeSemester } : {}) },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new ApiError('API_UNREACHABLE', `The Motion planner API is not reachable at ${base}. Start it with "npm run dev" in the MotionAI folder.`);
    }
    const body = await response.json().catch(() => ({})) as { data?: ServiceOutput<K>; error?: { code?: string; message?: string } };
    if (!response.ok) throw new ApiError(body.error?.code || 'REQUEST_FAILED', body.error?.message || response.statusText);
    const data = body.data as ServiceOutput<K>;
    if ((name === 'getStudentContext' || name === 'selectSemester') && data && typeof data === 'object' && 'semester' in data) {
      const id = (data as { semester?: { id?: string } }).semester?.id;
      if (id) activeSemester = id;
    }
    return data;
  }

  return {
    getStudentContext: input => call('getStudentContext', input),
    updateStudentProfile: input => call('updateStudentProfile', input),
    importSyllabus: input => call('importSyllabus', input),
    generateSemesterPlan: input => call('generateSemesterPlan', input),
    getSchedule: input => call('getSchedule', input),
    logStudySession: input => call('logStudySession', input),
    submitCheckIn: input => call('submitCheckIn', input),
    updateAvailability: input => call('updateAvailability', input),
    recordGrade: input => call('recordGrade', input),
    updateAcademicGoal: input => call('updateAcademicGoal', input),
    previewScheduleChanges: input => call('previewScheduleChanges', input),
    applyScheduleChanges: input => call('applyScheduleChanges', input),
    getDailyBriefing: input => call('getDailyBriefing', input),
    getAcademicProgress: input => call('getAcademicProgress', input),
    listSemesters: input => call('listSemesters', input),
    createSemester: input => call('createSemester', input),
    selectSemester: input => call('selectSemester', input),
    updateSemester: input => call('updateSemester', input),
    saveCourse: input => call('saveCourse', input),
    saveAssessment: input => call('saveAssessment', input),
    saveDocument: input => call('saveDocument', input),
    removeDocument: input => call('removeDocument', input),
    addCommitment: input => call('addCommitment', input)
  };
}
