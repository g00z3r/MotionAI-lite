export type ID = string;
export type LocalDate = string; // YYYY-MM-DD in StudentProfile.timezone
export type Timestamp = string; // ISO 8601 with offset
export interface StudentProfile { id: ID; name: string; timezone: string; semesterStart: LocalDate; semesterEnd: LocalDate; preferredSessionMinutes: number; studyPreference: 'morning' | 'afternoon' | 'evening' }
export interface Course { id: ID; code: string; name: string; color: string; difficulty: number; confidence: number; currentGrade: number; targetGrade: number; details?: CourseDetails }
export interface SourceEvidence { page: number; text: string; box?: {x:number;y:number;width:number;height:number}; heading?:string; method: 'row'|'table'|'paragraph'|'manual' }
export interface CourseDetails { term?:string|null; instructors?:string[]; contacts?:string[]; location?:string|null; delivery?:string|null; evidence?:SourceEvidence[] }
export interface Assessment { id: ID; courseId: ID; title: string; dueDate: LocalDate; start?: Timestamp; end?: Timestamp; weightPercent: number; gradePercent: number | null; evidence?:SourceEvidence[]; submission?:string }
export interface AcademicGoal { id: ID; courseId: ID; targetGrade: number; weeklyMinutes: number; studyWeekdays?:number[] }
export interface Availability { id: ID; weekday: number; startTime: string; endTime: string } // Monday=1, Sunday=7; HH:mm
export interface Commitment { id: ID; title: string; start: Timestamp; end: Timestamp }
interface SessionBase { id: ID; courseId: ID; assessmentId?: ID; date: LocalDate; durationMinutes: number; status: 'planned' | 'completed' | 'missed'; title: string }
export type StudySession = SessionBase & ({ mode: 'timed'; start: Timestamp; end: Timestamp } | { mode: 'flexible' });
export interface StudyLog { id: ID; sessionId: ID; date: LocalDate; actualMinutes: number; status: 'completed' | 'missed'; confidence?: number }
export interface DailyCheckIn { id: ID; date: LocalDate; confidence: Record<ID, number>; note: string }
export interface DailyBriefing { id: ID; date: LocalDate; text: string; plannedMinutes: number; completedMinutes: number }
export interface ScheduleChange { id: ID; sessionId: ID; before: StudySession | null; after: StudySession | null; reason: string }
export interface ScheduleIntent { excludeDates?: LocalDate[]; excludeCourseDates?: {courseId: ID; date: LocalDate}[]; moves?:{sessionId:ID;start:Timestamp;end:Timestamp}[] }
export type SimulationEdit = {kind:'removeCommitment';id:ID} | {kind:'editCommitment';id:ID;title:string;start:Timestamp;end:Timestamp} | {kind:'availability';availability:Availability[]} | {kind:'goalDays';goalId:ID;days:number[]};
export interface AcademicTime { mode: 'real' | 'simulation'; instant: Timestamp; zone: string; key: string; adjustable: boolean }
export interface ScheduleChangeProposal { id: ID; sourceRevision: number; clockKey?: string; reason: string; intent?: ScheduleIntent; changes: ScheduleChange[]; severity: 'minor' | 'major'; status: 'pending' | 'applied'; unscheduledMinutes: number }
export interface AcademicProgress { completedMinutes: number; plannedMinutes: number; completedSessions: number; averageGrade: number; gradedCourses?:number }
export interface StudentContext extends WorkspaceContext { revision: number; today: LocalDate; clock?: AcademicTime; profile: StudentProfile; courses: Course[]; assessments: Assessment[]; goals: AcademicGoal[]; availability: Availability[]; commitments: Commitment[]; sessions: StudySession[]; logs: StudyLog[]; checkIns: DailyCheckIn[]; proposals: ScheduleChangeProposal[] }
export interface Schedule { sessions: StudySession[]; commitments: Commitment[]; assessments: Assessment[]; activities?: AcademicOccurrence[] }
export interface StudyReport { sessionId: ID; actualMinutes: number; status: 'completed' | 'missed'; confidence?: number }
export interface CheckInInput { date: LocalDate; confidence: Record<ID, number>; note: string; reports: StudyReport[] }
export interface CheckInResult { checkIn: DailyCheckIn; proposal: ScheduleChangeProposal }
export interface SyllabusImport { filename: string; pdfBase64: string }
export interface ExtractionQuality { score:number; status:'confident'|'uncertain'|'conflicting'|'missing'|'selection'; reasons:string[] }
export interface DraftAssessment { title:string; dueDate:LocalDate|null; weightPercent:number|null; start?:Timestamp;end?:Timestamp; evidence?:SourceEvidence[]; quality?:ExtractionQuality; aggregate?:boolean; submission?:string; include?:boolean; existingId?:string; replace?:boolean }
export type ActivityKind='lecture'|'tutorial'|'lab'|'seminar'|'officeHours'|'review'|'help'|'reading'|'preparation'|'assessment';
export interface ActivitySchedule { startDate:LocalDate; endDate:LocalDate; weekdays:number[]; startTime:string; endTime:string; intervalWeeks?:number }
export interface ActivityPatch { title?:string; schedule?:ActivitySchedule; location?:string; cancelled?:boolean;kind?:ActivityKind;optional?:boolean;confirmed?:boolean;section?:string;person?:string;appointmentOnly?:boolean;dueDate?:LocalDate|null;weightPercent?:number|null;aggregate?:boolean;submission?:string }
export interface AcademicActivity { id:ID; courseId:ID; kind:ActivityKind; title:string; optional:boolean; confirmed:boolean; section?:string; location?:string; person?:string; appointmentOnly?:boolean; schedule?:ActivitySchedule; evidence?:SourceEvidence[]; quality?:ExtractionQuality; dueDate?:LocalDate|null; weightPercent?:number|null; aggregate?:boolean; submission?:string; relatedAssessmentId?:ID; exceptions?:{date:LocalDate;patch:ActivityPatch}[]; changes?:{from:LocalDate;patch:ActivityPatch}[] }
export interface AcademicOccurrence { id:ID; activityId:ID; courseId:ID; kind:ActivityKind; title:string; date:LocalDate; start:Timestamp;end:Timestamp;location?:string;optional:boolean;confirmed:boolean }
export interface AcademicException { id:ID; courseId?:ID; title:string; startDate:LocalDate;endDate:LocalDate; evidence?:SourceEvidence[] }
export interface DraftActivity extends Omit<AcademicActivity,'id'|'courseId'> { id?:string; include?:boolean; existingId?:string; replace?:boolean }
export interface AcademicDocumentFact { kind: 'requirement'|'rubric'|'reading'|'policy'|'choice'|'cancellation'|'opportunity'; text:string; evidence:SourceEvidence[]; include?:boolean }
export interface SyllabusDraft { knowledge?:AcademicDocumentFact[]; courseName: string | null; courseCode: string | null; details?:CourseDetails; assessments: DraftAssessment[]; activities?:DraftActivity[]; exceptions?:Omit<AcademicException,'id'|'courseId'>[]; warnings: string[] }
// Preview only. Legacy assessments contains complete rows; draft retains incomplete rows for review.
export interface SyllabusResult { course: Course; assessments: Assessment[]; source: 'local'; text: string; warnings: string[]; draft?: SyllabusDraft; importKey?:string; sourceRevision?:number; semesterId?:string; clockKey?:string; extraction?:{pages:number;rows:number;tables:number;milliseconds:number;ai?:{used:boolean;tasks:number;cached?:boolean;detail?:string;milliseconds?:number;partial?:boolean}} }
export interface Semester { id: string; label: string; start: LocalDate; end: LocalDate; sessional?: { teachingEnd: LocalDate; examsStart: LocalDate; sourceUrl: string } }
export interface CourseDocument { knowledge?:AcademicDocumentFact[]; id: string; courseId: string; title: string; filename: string; size: number; uploadedAt: Timestamp; provenance?: {sourceUrl:string;term:string;courseCode:string;sha256:string;format:'source-pdf'|'official-html-print';review:'source-checked'} }
export interface WorkspaceContext { semester: Semester; documents: CourseDocument[] }
export interface StudentContext { academicActivities?:AcademicActivity[]; academicExceptions?:AcademicException[]; syllabusImports?:{key:string;courseId:ID;documentId:ID}[]; academicVersion?:1 }
export interface ConfirmSyllabusInput { importKey:string; sourceRevision:number; semesterId:ID; clockKey?:string; courseId?:ID; filename:string;pdfBase64:string;draft:SyllabusDraft }
