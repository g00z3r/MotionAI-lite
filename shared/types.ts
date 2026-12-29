export type ID = string;
export type LocalDate = string; // YYYY-MM-DD in StudentProfile.timezone
export type Timestamp = string; // ISO 8601 with offset
export interface WorkspaceClock { mode: 'live' | 'simulated'; simulatedNow?: Timestamp }
export interface WorkloadOutlook {
  first: LocalDate; through: LocalDate; undated:number; beyond:number;
  items: {id:ID; courseId:ID; title:string; due:LocalDate; opens:LocalDate; finish:LocalDate; minutes:number;
    low:number; high:number; estimate:number; origin:string; category:string; samples:number; pace?:number; learned:number;
    reserved:number; missing:number; status:string; provisional:boolean; competing:string[]; finishAtRisk:boolean;
    fitNote?:string; cause:string;windowCapacity:number;available:number;byDate:Record<string,number>;startBy?:LocalDate; byWeek:Record<string,number>}[];
}
export interface ClassGapStudy { enabled: boolean; weekdays?: number[] }
export interface StudyWorkload { weeklyMinutes: number; dailyMinutes: number; latestFinish: string; restDays: number[]; protectedEvenings: number[]; minimumBreak: number; preferWeekends?:boolean }
export type PreparationKind = 'quiz' | 'test' | 'midterm' | 'final';
export type AssessmentKind = PreparationKind | 'assignment';
export interface StudyPlanning {
  mode: 'flexible' | 'timed' | 'on-request';
  optionalReview: boolean;
  preparationDays: Record<PreparationKind, number>;
  requireBreaks?: boolean;
  unscheduledSuggestions?: boolean;
  availabilityConfirmed?: true;
}
export interface WorkSchedule { knownThrough?: LocalDate; reminderOn?: LocalDate }
export interface StudentProfile { id: ID; name: string; timezone: string; semesterStart: LocalDate; semesterEnd: LocalDate; preferredSessionMinutes: number; studyPreference: 'morning' | 'afternoon' | 'evening'; classGapStudy?: ClassGapStudy; studyWorkload?: StudyWorkload; studyPlanning?: StudyPlanning; workSchedule?:WorkSchedule|null }
export interface Course { readingPaces?:{source:string;minutesPerPage:number}[]; id: ID; code: string; name: string; color: string; difficulty: number; confidence: number; currentGrade: number; targetGrade: number; details?: CourseDetails }
export interface SourceEvidence { page: number; text: string; box?: {x:number;y:number;width:number;height:number}; heading?:string; method: 'row'|'table'|'paragraph'|'manual'; locator?:string }
export interface GradingRule {
  kind: 'standard' | 'bestOf' | 'dropLowest' | 'redistribution';
  label: string;
  /** Normalized family or title pattern matching underlying assessments (e.g. "assignment", "midterm", "final exam") */
  matchPattern: string;
  weightPercent: number;
  count?: number;
  of?: number;
  dropCount?: number;
  perItemWeight?: number;
  condition?: string;
  targetPattern?: string;
}
export interface GradingScheme {
  id: string;
  label: string;
  rules: GradingRule[];
  totalWeightPercent: number;
}
export interface GradingPolicy {
  mode: 'weighted' | 'schemes' | 'passFail' | 'informational';
  selection?: 'highest' | 'studentChoice';
  schemes?: GradingScheme[];
  executable: boolean;
  limitationNote?: string;
  evidence?: SourceEvidence[];
}
export interface CourseDetails { term?:string|null; section?:string; crossListedCodes?:string[]; instructors?:string[]; contacts?:string[]; people?:CourseContact[]; location?:string|null; delivery?:string|null; lectureRelease?:string; gradingMode?:'weighted'|'passFail'|'informational'; gradingPolicy?:GradingPolicy; evidence?:SourceEvidence[] }
export interface WorkloadInputs {
  activity?: 'reading' | 'problems' | 'essay' | 'project' | 'exam' | 'assignment';
  complexity?: 'light'|'standard'|'demanding';
  quantity?: number; source?: string; minutesPerPage?: number;
  releaseDate?: LocalDate; finishDaysEarly?: number; pacing?: 'early' | 'even' | 'late';
  useHistory?: boolean;
}
export interface RemainingCorrection { minutes:number; afterLogId?:ID }
export interface Assessment { remainingCorrection?:RemainingCorrection; workload?: WorkloadInputs; id: ID; courseId: ID; title: string; dueDate: LocalDate; start?: Timestamp; end?: Timestamp; weightPercent: number; gradePercent: number | null; evidence?:SourceEvidence[]; submission?:string; groupId?:ID; estimatedStudyMinutes?:number; planningKind?:AssessmentKind; preparationDays?:number; deadlineStatus?:'stated'|'tentative' }
export interface AcademicGoal { id: ID; courseId: ID; targetGrade: number; weeklyMinutes: number; studyWeekdays?:number[] }
export interface Availability { id: ID; weekday: number; startTime: string; endTime: string } // Monday=1, Sunday=7; HH:mm
export interface Commitment { id: ID; title: string; start: Timestamp; end: Timestamp; category?:EventCategory; allDay?:boolean; seriesId?:ID }
export type StudyPurpose = 'lecture-review' | 'active-recall' | 'reading' | 'problem-solving' | 'assignment' | 'research' | 'writing' | 'exam-preparation' | 'cumulative-review';
export type StudyBlockKind = 'general' | 'dedicated';
interface SessionBase { id: ID; courseId: ID; assessmentId?: ID; date: LocalDate; durationMinutes: number; status: 'planned' | 'completed' | 'missed'; title: string; purpose?: StudyPurpose; reserved?: true; userPlaced?: true; postponements?: number; blockKind?: StudyBlockKind; seriesId?: ID }
export type StudySession = SessionBase & ({ mode: 'timed'; start: Timestamp; end: Timestamp } | { mode: 'flexible' });
export type StudyOutcome = 'finished' | 'progress' | 'struggling' | 'skipped';
export interface StudyLog extends StudyReport { workloadEvidence?: { courseId:string; category:string; source?:string; baseMinutes:number; quantity?:number }; id: ID; date: LocalDate }
export interface DailyCheckIn { id: ID; date: LocalDate; confidence: Record<ID, number>; note: string }
export interface DailyBriefing { id: ID; date: LocalDate; text: string; plannedMinutes: number; completedMinutes: number }
export interface ScheduleChange { id: ID; sessionId: ID; before: StudySession | null; after: StudySession | null; reason: string }
export interface ScheduleIntent { excludeDates?: LocalDate[]; excludeCourseDates?: {courseId: ID; date: LocalDate}[]; moves?:{sessionId:ID;start:Timestamp;end:Timestamp}[]; postpone?:{sessionId:ID;date:LocalDate} }
export type SimulationEdit = {kind:'removeCommitment';id:ID} | {kind:'editCommitment';id:ID;title:string;start:Timestamp;end:Timestamp} | {kind:'availability';availability:Availability[]} | {kind:'goalDays';goalId:ID;days:number[]};
export type CommitmentChange =
  | { kind: 'add'; title: string; start: Timestamp; end: Timestamp; timeOff?: boolean; category?:EventCategory; allDay?:boolean; applyIfUnchanged?:boolean; recurrence?:{until:LocalDate;intervalWeeks?:number}; workAhead?: { sessionId: ID; start: Timestamp } }
  | { kind: 'edit'; id: ID; title: string; start: Timestamp; end: Timestamp; category?:EventCategory;allDay?:boolean;applyIfUnchanged?:boolean }
  | { kind: 'remove'; id: ID };
export interface StudyShortfall { assessmentId: ID; minutes: number; estimateMinutes?:number }
export interface StudyPlanRequest {
  reason: string;
  dayOff?: LocalDate;
  preferences?: { planning: StudyPlanning; availability: Availability[] };
}
export interface ScheduleChangeProposal { id: ID; sourceRevision: number; reason: string; intent?: ScheduleIntent; range?: { start: LocalDate; end: LocalDate }; commitmentChange?: CommitmentChange; repairDates?:LocalDate[]; releaseAssessments?:ID[]; changes: ScheduleChange[]; severity: 'minor' | 'major'; status: 'pending' | 'applied' | 'discarded'; unscheduledMinutes: number; studyShortfalls?: StudyShortfall[]; studyLimitException?: boolean; studyPlan?: StudyPlanRequest }
export interface AcademicProgress { completedMinutes: number; plannedMinutes: number; completedSessions: number; averageGrade: number; flexibleAssessments?:{id:ID;completed:number;required?:number;before?:LocalDate;completedBefore?:number;requiredBefore?:number}[] }
export interface StudentContext extends WorkspaceContext { revision: number; today: LocalDate; clock?: WorkspaceClock; profile: StudentProfile; courses: Course[]; assessments: Assessment[]; goals: AcademicGoal[]; availability: Availability[]; commitments: Commitment[]; sessions: StudySession[]; logs: StudyLog[]; checkIns: DailyCheckIn[]; proposals: ScheduleChangeProposal[]; legacyStudyPlan?:true }
export interface Schedule { sessions: StudySession[]; commitments: Commitment[]; assessments: Assessment[]; deadlines?: (Omit<Assessment,'weightPercent'>&{weightPercent:number|null})[]; activities?: AcademicOccurrence[] }
export interface BlockRecommendation {
  courseId: ID;
  courseCode: string;
  assessmentId?: ID;
  title: string;
  suggestedMinutes: number;
  remainingMinutes: number;
  dueDate?: LocalDate;
  reason: string;
  studyTip?: string;
  score: number;
}
/** Pass 14.3 contextual learning guidance. Guidance never adds study demand or calendar entries. */
export type LearningKind = 'lecture-review' | 'class-prep' | 'assessment-practice' | 'assignment-checkin' | 'revisit-difficult' | 'spaced-review';
/** necessary: focus inside existing assessment work; checkpoint: a brief progress check; opportunity: worthwhile learning; optional: enrichment/review. */
export type LearningCategory = 'necessary' | 'checkpoint' | 'opportunity' | 'optional';
export interface LearningRecommendation {
  key: string;
  kind: LearningKind;
  category: LearningCategory;
  courseId: ID;
  courseCode: string;
  assessmentId?: ID;
  title: string;
  reason: string;
  /** One line shown inside an attached study block. */
  focus: string;
  /** Display only; never counted as workload. */
  suggestedMinutes: number;
  expires: LocalDate;
  topicWeek?: number;
  topic?: string;
  evidence: { occurrenceId?: ID; assessmentId?: ID; documentId?: ID; week?: number; logId?: ID; responseKey?: string };
  attachedSessionId?: ID;
  score: number;
}
export interface LearningGuidance { date: LocalDate; mode: 'normal' | 'crunch' | 'full' | 'rest' | 'outside'; items: LearningRecommendation[] }
export type LearningAction = 'done' | 'dismissed' | 'later';
export interface LearningResponse { key: string; courseId: ID; kind: LearningKind; action: LearningAction; date: LocalDate; topicWeek?: number }
export interface StudyReport { pagesRead?:number; remainingMinutes?:number; sessionId: ID; actualMinutes: number; timeNotReported?: true; status: 'completed' | 'missed'; confidence?: number; outcome?: StudyOutcome; courseId?: ID; assessmentId?: ID }
export interface CheckInInput { date: LocalDate; confidence: Record<ID, number>; note: string; reports: StudyReport[] }
export interface CheckInResult { checkIn: DailyCheckIn; proposal: ScheduleChangeProposal }
export interface SyllabusImport { filename: string; pdfBase64: string; useSemesterYear?:boolean; manual?:boolean }
export interface ExtractionQuality { score?:number; status:'confident'|'uncertain'|'conflicting'|'missing'|'selection'; reasons:string[] }
export type DeadlineStatus='stated'|'tentative'|'unknown'|'unannounced'|'ambiguous'|'conflicting';
export interface RelativeDeadline { meeting?: 'tutorial'|'lab'|'seminar'|'lecture'|'class'; weekOf?: LocalDate; weekNumber?: number; weekText?: string }
export type SyllabusFieldDecision = 'source-choice' | 'term-year' | 'student-entry' | 'left-open';
export interface DraftAssessment { title:string; dueDate:LocalDate|null; releaseDate?:LocalDate|null; weightPercent:number|null; start?:Timestamp;end?:Timestamp; evidence?:SourceEvidence[]; quality?:ExtractionQuality; aggregate?:boolean; submission?:string; include?:boolean; existingId?:string; replace?:boolean; dateOptions?:LocalDate[]; weightOptions?:number[]; deadlineStatus?:DeadlineStatus; parentTitle?:string; informational?:boolean; optional?:boolean; flexible?:FlexibleAssessment;
  relativeDeadline?: RelativeDeadline;
  deadlineYearSuggestion?: { value: LocalDate; evidence: SourceEvidence[] };
  dateSuggestions?: { value: LocalDate; evidence: SourceEvidence[]; inferredYear?: true; score?: number }[];
  weightSuggestions?: { value: number; evidence: SourceEvidence[]; score?: number }[];
  reviewDecisions?: Partial<Record<'date' | 'weight' | 'group', SyllabusFieldDecision>>;
}
export type ActivityKind='lecture'|'tutorial'|'lab'|'seminar'|'workshop'|'class'|'officeHours'|'review'|'help'|'reading'|'preparation'|'assessment';
export interface ActivitySchedule { startDate:LocalDate; endDate:LocalDate; weekdays:number[]; startTime:string; endTime:string; intervalWeeks?:number }
export interface ActivityPatch { delivery?:string; title?:string; schedule?:ActivitySchedule; location?:string; cancelled?:boolean;kind?:ActivityKind;optional?:boolean;confirmed?:boolean;section?:string;person?:string;contactId?:ID|null;appointmentOnly?:boolean;dueDate?:LocalDate|null;weightPercent?:number|null;aggregate?:boolean;submission?:string }
export interface AcademicActivity { timetableSources?:string[]; delivery?:string; remainingCorrection?:RemainingCorrection; workload?: WorkloadInputs; estimatedStudyMinutes?:number; id:ID; courseId:ID; kind:ActivityKind; title:string; optional:boolean; confirmed:boolean; section?:string; location?:string; person?:string; contactId?:ID|null; appointmentOnly?:boolean; schedule?:ActivitySchedule; evidence?:SourceEvidence[]; quality?:ExtractionQuality; dueDate?:LocalDate|null; start?:Timestamp; end?:Timestamp; weightPercent?:number|null; aggregate?:boolean; informational?:boolean; optionalAssessment?:boolean; parentTitle?:string; deadlineStatus?:DeadlineStatus; relativeDeadline?:RelativeDeadline; submission?:string; relatedAssessmentId?:ID; groupId?:ID; flexible?:FlexibleAssessment; completions?:LocalDate[]; exceptions?:{date:LocalDate;patch:ActivityPatch}[]; changes?:{from:LocalDate;patch:ActivityPatch}[] }
export interface AcademicOccurrence { id:ID; activityId:ID; courseId:ID; kind:ActivityKind; title:string; date:LocalDate; start:Timestamp;end:Timestamp;location?:string;optional:boolean;confirmed:boolean }
export interface AcademicException { id:ID; courseId?:ID; activityIds?:ID[]; title:string; startDate:LocalDate;endDate:LocalDate; evidence?:SourceEvidence[]; kind?:'cancellation'|'week'|'break' }
export interface DraftActivity extends Omit<AcademicActivity,'id'|'courseId'> { id?:string; include?:boolean; existingId?:string; replace?:boolean }
export interface AcademicDocumentFact { kind: 'requirement'|'rubric'|'reading'|'resource'|'policy'|'choice'|'cancellation'|'opportunity'|'grading'|'topic'; text:string; evidence:SourceEvidence[]; include?:boolean; label?:string; week?:number; completeness?:'partial' }
export interface SyllabusDraft { courseCodeOptions?:{value:string;label:string;evidence?:SourceEvidence[]}[]; knowledge?:AcademicDocumentFact[]; courseName: string | null; courseCode: string | null; details?:CourseDetails; assessments: DraftAssessment[]; activities?:DraftActivity[]; exceptions?:Omit<AcademicException,'id'|'courseId'>[]; suggestedWeeks?:{date:LocalDate;startDate:LocalDate;endDate:LocalDate;evidence:SourceEvidence[]}[]; warnings: string[] }
// Preview only. Legacy assessments contains complete rows; draft retains incomplete rows for review.
export type SyllabusSourceRow = SourceEvidence & { tableHeader?: boolean; column?: number };
export interface SyllabusResult { course: Course; assessments: Assessment[]; source: 'local'; text: string; warnings: string[]; draft?: SyllabusDraft; importKey?:string; importerVersion?:string; sourceRevision?:number; semesterId?:string; extraction?:{pages:number;rows:number;tables:number;milliseconds:number}; docxPreview?: import('./docxPreview').DocxBlock[]; sourceRows?: SyllabusSourceRow[] }
export interface Semester { id: string; label: string; start: LocalDate; end: LocalDate }
export interface CourseDocument { knowledge?:AcademicDocumentFact[]; id: string; courseId: string; title: string; filename: string; size: number; uploadedAt: Timestamp }
export interface WorkspaceContext { semester: Semester; documents: CourseDocument[] }
export interface StudentContext { learningResponses?:LearningResponse[] }
export interface StudentContext { calendarImports?:import('./integrations').CalendarImportReceipt[] }
export interface StudentContext {
  studyDaysOff?: LocalDate[];
  studySuggestionsThrough?: LocalDate;
  schoolDates?: import('./registrarDates').RegistrarDate[];
}
export interface StudentContext {
  lmsImports?:import('./integrations').LmsReceipt[];
  integrationUpdates?:import('./integrations').IntegrationUpdate[];
  integrationsActivated?:string[];
  courseConsolidations?: { course: Course; originalGoals: AcademicGoal[]; into: ID; sourceRevision: number; archivedFacts: AcademicActivity[] }[];
}
export interface StudentContext { academicActivities?:AcademicActivity[]; academicExceptions?:AcademicException[]; syllabusImports?:{key:string;courseId:ID;documentId:ID}[]; academicVersion?:1 }
export interface ConfirmSyllabusInput { importKey:string; sourceRevision:number; semesterId:ID; courseId?:ID; filename:string;pdfBase64:string;draft:SyllabusDraft; extendSemester?:{start:LocalDate;end:LocalDate} }
export interface CourseContact { id:ID; name?:string; role?:'instructor'|'ta'|'other'; email?:string; office?:string; other?:string; evidence?:SourceEvidence[] }
export interface FlexibleAssessment { count?:number; itemWeight?:number; cadence?:'weekly'; opens?:LocalDate; closes?:LocalDate; milestone?:{count:number;before:LocalDate}; notes?:string }
export type EventCategory='personal'|'work'|'appointment'|'timeOff';
