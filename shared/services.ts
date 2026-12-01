import type { AcademicGoal, AcademicProgress, Assessment, Availability, CheckInInput, CheckInResult, DailyBriefing, LocalDate, Schedule, ScheduleChangeProposal, StudentContext, StudentProfile, StudyLog, StudyReport, SyllabusImport, SyllabusResult } from './types';
export interface ApplicationServices {
  confirmSyllabus(input:import('./types').ConfirmSyllabusInput):Promise<{courseId:string;documentId:string;assessments:number;activities:number;reused:boolean}>;
  saveAcademicActivity(input:{activity:Omit<import('./types').AcademicActivity,'id'> & {id?:string}}):Promise<import('./types').AcademicActivity>;
  editAcademicActivity(input:{id:string;scope:'one'|'future'|'all';date:string;patch:import('./types').ActivityPatch}):Promise<import('./types').AcademicActivity>;
  attendAcademicOpportunity(input:{activityId:string;date:string}):Promise<import('./types').Commitment>;
  getStudentContext(input: Record<string, never>): Promise<StudentContext>;
  updateStudentProfile(input: { patch: Partial<Pick<StudentProfile, 'name' | 'preferredSessionMinutes' | 'studyPreference'>> }): Promise<StudentProfile>;
  importSyllabus(input: SyllabusImport): Promise<SyllabusResult>;
  generateSemesterPlan(input: { start: LocalDate; end: LocalDate }): Promise<ScheduleChangeProposal>;
  getSchedule(input: { start: LocalDate; end: LocalDate }): Promise<Schedule>;
  logStudySession(input: StudyReport): Promise<StudyLog>;
  submitCheckIn(input: CheckInInput): Promise<CheckInResult>;
  updateAvailability(input: { availability: Availability[]; commitments?: import('./types').Commitment[] }): Promise<Availability[]>;
  recordGrade(input: { assessmentId: string; gradePercent: number }): Promise<Assessment>;
  updateAcademicGoal(input: { goalId: string; targetGrade?: number; weeklyMinutes?: number;studyWeekdays?:number[]|null }): Promise<AcademicGoal>;
  previewScheduleChanges(input: { reason: string; intent?: import('./types').ScheduleIntent }): Promise<ScheduleChangeProposal>;
  simulateScheduleChanges(input: { reason: string; intent?: import('./types').ScheduleIntent; edits?:import('./types').SimulationEdit[] }): Promise<ScheduleChangeProposal>;
  getConversation(input: {id:string}): Promise<Record<string,unknown> | null>;
  saveConversation(input: {id:string; state:Record<string,unknown>}): Promise<void>;
  undoAcademicEdit(input: {semesterId:string; before:StudentContext; after:StudentContext}): Promise<{restored:boolean}>;
  applyScheduleChanges(input: { proposalId: string; approved: boolean }): Promise<ScheduleChangeProposal>;
  getDailyBriefing(input: { date: LocalDate }): Promise<DailyBriefing>;
  getAcademicProgress(input: Record<string, never>): Promise<AcademicProgress>;
}
export type ServiceName = keyof ApplicationServices;
export type ServiceInput<K extends ServiceName> = Parameters<ApplicationServices[K]>[0];
export type ServiceOutput<K extends ServiceName> = Awaited<ReturnType<ApplicationServices[K]>>;

export interface ApplicationServices {
  listSemesters(input: Record<string, never>): Promise<import('./types').Semester[]>;
  createSemester(input: {label:string;start:string;end:string}): Promise<import('./types').Semester>;
  selectSemester(input: {id:string}): Promise<StudentContext>;
  saveCourse(input: {id?:string;code:string;name:string;color:string;difficulty:number;confidence:number;targetGrade:number;currentGrade?:number;details?:import('./types').CourseDetails}): Promise<import('./types').Course>;
  saveAssessment(input: {id?:string;courseId:string;title:string;dueDate:string;start?:string;end?:string;weightPercent:number}): Promise<Assessment>;
  saveDocument(input: {id?:string;courseId:string;title:string;filename?:string;base64?:string}): Promise<import('./types').CourseDocument>;
  removeDocument(input: {id:string}): Promise<{removed:boolean}>;
}
export interface ApplicationServices { updateSemester(input:{label:string;start:string;end:string}):Promise<import('./types').Semester>; }
export interface ApplicationServices {
  addCommitment(input: {title:string;start:import('./types').Timestamp;end:import('./types').Timestamp}): Promise<import('./types').Commitment>;
  editCommitment(input: {id:string;title:string;start:import('./types').Timestamp;end:import('./types').Timestamp}): Promise<import('./types').Commitment>;
  removeCommitment(input: {id:string}): Promise<{removed:boolean}>;
}

export interface ApplicationServices { inspectDocument(input:{id:string;question?:string}):Promise<{documentId:string;title:string;passages:import('./types').SourceEvidence[];partial:boolean;ai:{used:boolean;model?:string;detail?:string}}>; }
