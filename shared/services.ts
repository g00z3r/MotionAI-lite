import type { AcademicGoal, AcademicProgress, Assessment, Availability, CheckInInput, CheckInResult, DailyBriefing, LocalDate, Schedule, ScheduleChangeProposal, StudentContext, StudentProfile, StudyLog, StudyReport, SyllabusImport, SyllabusResult } from './types';
export interface ApplicationServices {
  getStudentContext(input: Record<string, never>): Promise<StudentContext>;
  updateStudentProfile(input: { patch: Partial<Pick<StudentProfile, 'name' | 'preferredSessionMinutes' | 'studyPreference'>> }): Promise<StudentProfile>;
  importSyllabus(input: SyllabusImport): Promise<SyllabusResult>;
  generateSemesterPlan(input: { start: LocalDate; end: LocalDate }): Promise<ScheduleChangeProposal>;
  getSchedule(input: { start: LocalDate; end: LocalDate }): Promise<Schedule>;
  logStudySession(input: StudyReport): Promise<StudyLog>;
  submitCheckIn(input: CheckInInput): Promise<CheckInResult>;
  updateAvailability(input: { availability: Availability[] }): Promise<Availability[]>;
  recordGrade(input: { assessmentId: string; gradePercent: number }): Promise<Assessment>;
  updateAcademicGoal(input: { goalId: string; targetGrade: number; weeklyMinutes: number }): Promise<AcademicGoal>;
  previewScheduleChanges(input: { reason: string }): Promise<ScheduleChangeProposal>;
  applyScheduleChanges(input: { proposalId: string; approved: boolean }): Promise<ScheduleChangeProposal>;
  getDailyBriefing(input: { date: LocalDate }): Promise<DailyBriefing>;
  getAcademicProgress(input: Record<string, never>): Promise<AcademicProgress>;
}
export type ServiceName = keyof ApplicationServices;
export type ServiceInput<K extends ServiceName> = Parameters<ApplicationServices[K]>[0];
export type ServiceOutput<K extends ServiceName> = Awaited<ReturnType<ApplicationServices[K]>>;
