export type ID = string;
export type LocalDate = string; // YYYY-MM-DD in StudentProfile.timezone
export type Timestamp = string; // ISO 8601 with offset
export interface StudentProfile { id: ID; name: string; timezone: string; semesterStart: LocalDate; semesterEnd: LocalDate; preferredSessionMinutes: number; studyPreference: 'morning' | 'afternoon' | 'evening' }
export interface Course { id: ID; code: string; name: string; color: string; difficulty: number; confidence: number; currentGrade: number; targetGrade: number }
export interface Assessment { id: ID; courseId: ID; title: string; dueDate: LocalDate; start?: Timestamp; end?: Timestamp; weightPercent: number; gradePercent: number | null }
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
export interface ScheduleChangeProposal { id: ID; sourceRevision: number; reason: string; intent?: ScheduleIntent; changes: ScheduleChange[]; severity: 'minor' | 'major'; status: 'pending' | 'applied'; unscheduledMinutes: number }
export interface AcademicProgress { completedMinutes: number; plannedMinutes: number; completedSessions: number; averageGrade: number }
export interface StudentContext extends WorkspaceContext { revision: number; today: LocalDate; profile: StudentProfile; courses: Course[]; assessments: Assessment[]; goals: AcademicGoal[]; availability: Availability[]; commitments: Commitment[]; sessions: StudySession[]; logs: StudyLog[]; checkIns: DailyCheckIn[]; proposals: ScheduleChangeProposal[] }
export interface Schedule { sessions: StudySession[]; commitments: Commitment[]; assessments: Assessment[] }
export interface StudyReport { sessionId: ID; actualMinutes: number; status: 'completed' | 'missed'; confidence?: number }
export interface CheckInInput { date: LocalDate; confidence: Record<ID, number>; note: string; reports: StudyReport[] }
export interface CheckInResult { checkIn: DailyCheckIn; proposal: ScheduleChangeProposal }
export interface SyllabusImport { filename: string; pdfBase64: string }
export interface SyllabusDraft { courseName: string | null; courseCode: string | null; assessments: { title: string; dueDate: LocalDate | null; weightPercent: number | null }[]; warnings: string[] }
// Preview only. Legacy assessments contains complete rows; draft retains incomplete rows for review.
export interface SyllabusResult { course: Course; assessments: Assessment[]; source: 'local'; text: string; warnings: string[]; draft?: SyllabusDraft }
export interface Semester { id: string; label: string; start: LocalDate; end: LocalDate }
export interface CourseDocument { id: string; courseId: string; title: string; filename: string; size: number; uploadedAt: Timestamp }
export interface WorkspaceContext { semester: Semester; documents: CourseDocument[] }
