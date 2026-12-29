import type { AcademicGoal, AcademicProgress, Assessment, Availability, CheckInInput, CheckInResult, DailyBriefing, LocalDate, Schedule, ScheduleChangeProposal, StudentContext, StudentProfile, StudyLog, StudyReport, SyllabusImport, SyllabusResult } from './types';
import type { TimetableExtraction, TimetableFile, TimetablePlan, TimetableSelection } from './timetable';
import type { CommitSemesterOnboardingInput, CommitSemesterOnboardingResult } from './semesterDraft';
export interface ApplicationServices {
  commitSemesterOnboarding(input:CommitSemesterOnboardingInput):Promise<CommitSemesterOnboardingResult>;
  extractTimetable(input:TimetableFile):Promise<TimetableExtraction>;
  extractTimetableFeed(input:{url:string}):Promise<TimetableExtraction>;
  previewCalendarImport(input:import('./integrations').CalendarSource):Promise<import('./integrations').CalendarImportPreview>;
  confirmCalendarImport(input:import('./integrations').CalendarImportSelection):Promise<{saved:number;skipped:number}>;
  beginLmsImport(input:{provider:import('./integrations').LmsProvider}):Promise<import('./integrations').LmsPair>;
  getLmsReview(input:{pairId:string}):Promise<import('./integrations').LmsReview|null>;
  confirmLmsImport(input:import('./integrations').LmsConfirmation):Promise<{courses:number;assignments:number;announcements:number}>;
  listLmsWatches(input:Record<string,never>):Promise<import('./integrations').LmsWatchStatus[]>;
  updateLmsWatch(input:{id:string;action:'pause'|'resume'|'disconnect'|'refresh'}):Promise<void>;
  listConnections(input:Record<string,never>):Promise<import('./integrations').ConnectionSnapshot>;
  connectOAuth(input:{provider:import('./integrations').OAuthProvider;replaceId?:string}):Promise<{url:string}>;
  connectCalendarFeed(input:{url:string}):Promise<{id:string}>;
  configureConnection(input:import('./integrations').ConnectionSettings & {id:string}):Promise<void>;
  disconnectConnection(input:{id:string}):Promise<{disconnected:boolean}>;
  syncConnection(input:{id:string}):Promise<void>;
  syncConnections(input:{auto:true}):Promise<void>;
  reviewConnectedCalendar(input:{id:string}):Promise<import('./integrations').CalendarImportPreview>;
  reviewConnectedMail(input:{id:string}):Promise<import('./integrations').MailReview>;
  confirmConnectedMail(input:{connectionId:string;revision:number;updateIds:string[]}):Promise<{saved:number}>;
  saveSelectedClassEmail(input:import('./integrations').SelectedClassEmail):Promise<{saved:boolean}>;
  previewTimetable(input:TimetableSelection):Promise<TimetablePlan>;
  confirmTimetable(input:TimetableSelection):Promise<{changed:number;courses:number}>;
  saveAssessmentGroup(input:{id?:string;courseId:string;title:string;weightPercent:number|null;componentIds:string[];mergeFromId?:string;flexible?:import('./types').FlexibleAssessment;optional?:boolean}):Promise<import('./types').AcademicActivity>;
  reportFlexibleAssessment(input:{id:string;date:string;completed:boolean}):Promise<import('./types').AcademicActivity>;
  saveTeachingException(input:{removeId:string;courseId?:string}|{courseId?:string;sourceRevision?:number;exception:Pick<import('./types').AcademicException,'title'|'startDate'|'endDate'> & {kind:NonNullable<import('./types').AcademicException['kind']>}}):Promise<import('./types').AcademicException[]>;
  confirmSyllabus(input:import('./types').ConfirmSyllabusInput):Promise<{courseId:string;documentId:string;assessments:number;activities:number;reused:boolean}>;
  saveAcademicActivity(input:{activity:Omit<import('./types').AcademicActivity,'id'> & {id?:string}}):Promise<import('./types').AcademicActivity>;
  editAcademicActivity(input:{id:string;scope:'one'|'future'|'all';date:string;patch:import('./types').ActivityPatch}):Promise<import('./types').AcademicActivity>;
  attendAcademicOpportunity(input:{activityId:string;date:string}):Promise<import('./types').Commitment>;
  getWorkloadOutlook(input:Record<string,never>):Promise<import('./types').WorkloadOutlook>;
  saveWorkload(input:{remainingMinutes?:number|null;assessmentId:string;sourceRevision:number;workload:import('./types').WorkloadInputs;estimatedStudyMinutes:number|null}):Promise<void>;
  getStudentContext(input: Record<string, never>): Promise<StudentContext>;
  getStudyPreview(input: Record<string, never>): Promise<StudentContext['sessions']>;
  updateStudentProfile(input: { patch: Partial<Pick<StudentProfile, 'name' | 'preferredSessionMinutes' | 'studyPreference'>> }): Promise<StudentProfile>;
  importSyllabus(input: SyllabusImport): Promise<SyllabusResult>;
  generateSemesterPlan(input: { start: LocalDate; end: LocalDate }): Promise<ScheduleChangeProposal>;
  getSchedule(input: { start: LocalDate; end: LocalDate }): Promise<Schedule>;
  reportAssessmentWork(input:{assessmentId:string;sourceRevision:number;actualMinutes?:number;outcome:'progress'|'struggling'|'finished';remainingMinutes?:number;pagesRead?:number}):Promise<StudyLog>;
  logStudySession(input: StudyReport): Promise<StudyLog>;
  submitCheckIn(input: CheckInInput): Promise<CheckInResult>;
  saveStudyPreferences(input:{profile:Pick<StudentProfile,'name'|'preferredSessionMinutes'|'studyPreference'|'classGapStudy'|'studyWorkload'|'studyPlanning'|'workSchedule'>;availability:Availability[]}):Promise<Availability[]>;
  updateAvailability(input: { availability: Availability[]; commitments?: import('./types').Commitment[] }): Promise<Availability[]>;
  recordGrade(input: { assessmentId: string; gradePercent: number }): Promise<Assessment>;
  updateAcademicGoal(input: { goalId: string; targetGrade?: number; weeklyMinutes?: number;studyWeekdays?:number[]|null }): Promise<AcademicGoal>;
  previewScheduleChanges(input: { reason: string; applyIfSimple?: boolean; intent?: import('./types').ScheduleIntent }): Promise<ScheduleChangeProposal>;
  previewStudyPlan(input: import('./types').StudyPlanRequest): Promise<ScheduleChangeProposal>;
  extendStudyPlan(input: Record<string, never>): Promise<{ extended: boolean }>;
  simulateScheduleChanges(input: { reason: string; intent?: import('./types').ScheduleIntent; edits?:import('./types').SimulationEdit[] }): Promise<ScheduleChangeProposal>;
  previewCommitmentChange(input: import('./types').CommitmentChange): Promise<ScheduleChangeProposal>;
  discardScheduleProposal(input: { proposalId: string }): Promise<void>;
  refreshScheduleProposal(input: { proposalId: string }): Promise<ScheduleChangeProposal>;
  applyScheduleChanges(input: { proposalId: string; approved: boolean }): Promise<ScheduleChangeProposal>;
  getDailyBriefing(input: { date: LocalDate }): Promise<DailyBriefing>;
  getAcademicProgress(input: Record<string, never>): Promise<AcademicProgress>;
}
export type ServiceName = keyof ApplicationServices;
export type ServiceInput<K extends ServiceName> = Parameters<ApplicationServices[K]>[0];
export type ServiceOutput<K extends ServiceName> = Awaited<ReturnType<ApplicationServices[K]>>;

export interface ApplicationServices {
  listSemesters(input: Record<string, never>): Promise<import('./types').Semester[]>;
 createSemester(input: SemesterSetupInput): Promise<import('./types').Semester>;
  selectSemester(input: {id:string}): Promise<StudentContext>;
  consolidateImportedCourse(input: { semesterId: string; sourceRevision: number; importedCourseId: string; savedCourseId: string }): Promise<import('./types').Course>;
  saveCourse(input: {id?:string;code:string;name:string;color:string;difficulty:number;confidence:number;targetGrade:number;currentGrade?:number;details?:import('./types').CourseDetails}): Promise<import('./types').Course>;
  saveAssessment(input: {id?:string;courseId:string;title:string;dueDate:string;start?:string;end?:string;weightPercent:number;estimatedStudyMinutes?:number|null;planningKind?:Assessment['planningKind']|null;preparationDays?:number|null;deadlineStatus?:Assessment['deadlineStatus']}): Promise<Assessment>;
  saveDocument(input: {id?:string;courseId:string;title:string;filename?:string;base64?:string}): Promise<import('./types').CourseDocument>;
  removeDocument(input: {id:string}): Promise<{removed:boolean}>;
}
export type SemesterSetupInput = Omit<import('./types').Semester, 'id'> & { schoolDates?: import('./registrarDates').SchoolDateSelection };
export interface ApplicationServices { updateSemester(input:SemesterSetupInput):Promise<import('./types').Semester>; }
export interface ApplicationServices {
  addCommitment(input: Omit<import('./types').Commitment,'id'|'seriesId'>): Promise<import('./types').Commitment>;
  editCommitment(input: {id:string;title:string;start:import('./types').Timestamp;end:import('./types').Timestamp}): Promise<import('./types').Commitment>;
  removeCommitment(input: {id:string}): Promise<{removed:boolean}>;
}

export interface ApplicationServices {
  inspectDocument(input:{id:string;search?:string;offset?:number;includeDelivery?:boolean}):Promise<{documentId:string;title:string;passages:import('./types').SourceEvidence[];total:number;knowledge:import('./types').AcademicDocumentFact[];courseDelivery?:{mode?:string;lectureRelease?:string}}>;
  setSimulatedClock(input: { now: import('./types').Timestamp | null }): Promise<StudentContext>;
  createStudyBlock(input: {
    date: LocalDate;
    start: import('./types').Timestamp;
    end: import('./types').Timestamp;
    blockKind?: import('./types').StudyBlockKind;
    courseId?: string;
    assessmentId?: string;
    title?: string;
    reserved?: boolean;
    recurrence?: { until: LocalDate; intervalWeeks?: number };
  }): Promise<{ created: import('./types').StudySession[]; count: number }>;
  updateStudyBlock(input: {
    sessionId: string;
    date?: LocalDate;
    start?: import('./types').Timestamp;
    end?: import('./types').Timestamp;
    durationMinutes?: number;
    mode?: 'timed' | 'flexible';
    blockKind?: import('./types').StudyBlockKind;
    courseId?: string;
    assessmentId?: string | null;
    title?: string;
    reserved?: boolean;
  }): Promise<import('./types').StudySession>;
  deleteStudyBlock(input: { sessionId: string; scope?: 'one' | 'series' }): Promise<{ removed: number }>;
  getBlockRecommendations(input: { date: LocalDate; durationMinutes: number; excludeSessionId?: string }): Promise<import('./types').BlockRecommendation[]>;
  /** Read-only contextual learning guidance for the workspace day. Adds no workload and no calendar entries. */
  getLearningGuidance(input: { date?: LocalDate }): Promise<import('./types').LearningGuidance>;
  /** Records done, dismissed or later for a currently shown recommendation. Never changes sessions, logs or proposals. */
  respondToLearning(input: { key: string; action: import('./types').LearningAction | 'restore' }): Promise<import('./types').LearningResponse>;
  /** Quiet optional BYOK AI assist configuration (never exposes raw API key). */
  getAiAssistConfig(input: Record<string, never>): Promise<import('./aiAssist').AiAssistPublicConfig>;
  saveAiAssistConfig(input: import('./aiAssist').SaveAiAssistConfigInput): Promise<import('./aiAssist').AiAssistPublicConfig>;
  assistSyllabusQuestion(input: import('./aiAssist').AssistSyllabusQuestionInput): Promise<import('./aiAssist').AssistSyllabusQuestionResult>;
}
