import { consolidateCourseSchema } from '../features/academic/courseConsolidation';
import { z } from 'zod';
import type { ServiceName } from '../../shared/services';
import { meetingSchema, timetableFileSchema,timetableSelectionSchema } from '../features/academic/timetableImport';
import { calendarSelectionSchema, calendarSourceSchema, timetableFeedSchema } from '../features/integrations/calendarSchemas';
import { beginLmsSchema, confirmLmsSchema, reviewLmsSchema, updateLmsWatchSchema } from '../features/integrations/lmsSchemas';
import { configureConnectionSchema, confirmMailSchema, connectFeedSchema, connectionIdSchema, connectOAuthSchema, selectedClassEmailSchema, syncConnectionsSchema } from '../features/integrations/connectionSchemas';
import { activitySchema, confirmSyllabusSchema, editActivitySchema, detailsSchema, syllabusDraftSchema, syllabusFileSchema, groupInput, completionInput, exceptionInput } from '../features/academic/academicSchema';
const date = z.iso.date();
const id = z.string().min(1).max(200);
const confidence = z.number().int().min(1).max(5);
const minutes = z.number().int().min(0).max(10080);
const percent = z.number().min(0).max(100);
const weekdays=z.array(z.number().int().min(1).max(7)).max(7).refine(days=>new Set(days).size===days.length,'Weekdays must be unique.');
const range = z.object({ start: date, end: date }).refine(v => v.start <= v.end, 'Start must be before end.');
export const studyReportSchema = z.object({
  sessionId: id, actualMinutes: minutes, timeNotReported: z.literal(true).optional(), status: z.enum(['completed','missed']), confidence: confidence.optional(),
  pagesRead:z.number().int().min(1).max(10000).optional(), remainingMinutes:minutes.min(1).optional(),
  outcome:z.enum(['finished','progress','struggling','skipped']).optional(),
  courseId: id.optional(),
  assessmentId: id.optional()
}).strict().refine(v=>(v.pagesRead===undefined || (v.actualMinutes>0 && v.status==='completed')) &&
  (v.remainingMinutes===undefined || v.outcome==='progress'||v.outcome==='struggling'),'Report progress or difficulty with remaining effort.')
  .refine(v => v.status !== 'missed' || v.actualMinutes === 0, 'Missed sessions must have zero minutes.')
  .refine(v => !v.timeNotReported || v.actualMinutes === 0 && v.status === 'completed' && !!v.outcome, 'An untimed report needs a completed session outcome.')
  .refine(v => !v.outcome || (v.outcome === 'skipped') === (v.status === 'missed'), 'Choose an outcome that matches the report.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const availabilityWindow=z.object({id,weekday:z.number().int().min(1).max(7),startTime:time,endTime:time.or(z.literal('24:00'))}).refine(v=>v.startTime<v.endTime,'End must follow start.');
const gapWeekdays=z.array(z.number().int().min(1).max(7)).max(7).refine(days=>new Set(days).size===days.length,'Choose each weekday at most once.');
const classGapStudy=z.object({enabled:z.boolean(),weekdays:gapWeekdays.optional()}).strict();
const studyWorkload=z.object({
  weeklyMinutes:z.number().int().min(0).max(2400), dailyMinutes:z.number().int().min(0).max(360),
  latestFinish:time.or(z.literal('24:00')), restDays:weekdays, protectedEvenings:weekdays,
  minimumBreak:z.number().int().min(5).max(30), preferWeekends:z.boolean().optional()
}).strict();
const preparationDays = z.number().int().min(1).max(42);
const studyPlanning = z.object({
  mode: z.enum(['flexible', 'timed', 'on-request']),
  optionalReview: z.boolean(),
  preparationDays: z.object({quiz: preparationDays, test: preparationDays, midterm: preparationDays, final: preparationDays}).strict(),
  requireBreaks: z.boolean().optional(),
  unscheduledSuggestions: z.boolean().optional(),
  availabilityConfirmed: z.literal(true).optional()
}).strict();
export const studyPreferencesSchema=z.object({profile:z.object({name:z.string().trim().min(1).max(100),preferredSessionMinutes:z.number().int().min(5).max(240),studyPreference:z.enum(['morning','afternoon','evening']),classGapStudy:classGapStudy.optional(),studyWorkload:studyWorkload.optional(),studyPlanning:studyPlanning.optional(),workSchedule:z.object({knownThrough:date.optional(),reminderOn:date.optional()}).strict().nullable().optional()}).strict(),availability:z.array(availabilityWindow).max(50)}).strict();
export const studyPlanSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  dayOff: date.optional(),
  preferences: z.object({ planning: studyPlanning, availability: z.array(availabilityWindow).max(50) }).strict().optional()
}).strict().refine(input => !input.dayOff || !input.preferences, 'Preview study hours and time off separately.');
const semesterSetup = z.object({
  label: z.string().min(1).max(80), start: date, end: date,
  schoolDates: z.object({ school: z.enum(['mcmaster', 'waterloo', 'york']), term: z.string().min(1).max(80), preview: z.string().min(1).max(2000) }).strict().optional()
}).strict().refine(value => value.start <= value.end);
const eventCategory=z.enum(['personal','work','appointment','timeOff']);
const eventFields={title:z.string().trim().min(1).max(200),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),category:eventCategory.optional(),allDay:z.boolean().optional()};
export const commitmentInput = z.object({...eventFields}).refine(v=>Date.parse(v.end)>Date.parse(v.start), 'End must be later than start.');
export const scheduleIntent = z.object({excludeDates:z.array(date).max(100).optional(),excludeCourseDates:z.array(z.object({courseId:id,date})).max(1000).optional(),moves:z.array(z.object({sessionId:id,start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true})}).refine(v=>Date.parse(v.end)>Date.parse(v.start))).max(50).optional(),postpone:z.object({sessionId:id,date}).strict().optional()}).strict();
export const independentReportSchema=z.object({assessmentId:id,sourceRevision:z.number().int().nonnegative(),actualMinutes:minutes.min(1).optional(),
  outcome:z.enum(['progress','struggling','finished']),remainingMinutes:minutes.min(1).optional(),pagesRead:z.number().int().min(1).max(10000).optional()
}).strict().refine(v=>v.remainingMinutes===undefined || v.outcome!=='finished','Finished work has no remaining minutes.')
  .refine(v=>v.pagesRead===undefined || v.actualMinutes!==undefined,'Add actual minutes to record reading pace.');
export const saveWorkloadSchema=z.object({remainingMinutes:minutes.min(1).nullable().optional(),assessmentId:id,sourceRevision:z.number().int().nonnegative(),estimatedStudyMinutes:minutes.nullable(),
    workload:z.object({activity:z.enum(['reading','problems','essay','project','exam','assignment']).optional(),
      complexity:z.enum(['light','standard','demanding']).optional(),quantity:z.number().int().positive().max(100000).optional(),source:z.string().trim().min(1).max(120).optional(),
      minutesPerPage:z.number().gt(0).max(120).optional(),releaseDate:date.optional(),finishDaysEarly:z.number().int().min(0).max(90).optional(),
      pacing:z.enum(['early','even','late']).optional(),useHistory:z.boolean().optional()}).strict()
      .refine(w=>(!w.source && !w.minutesPerPage)||w.activity==='reading','Select reading for source and pace.')
  }).strict();
export const commitSemesterOnboardingSchema = z.object({
  semesterId: id,
  sourceRevision: z.number().int().nonnegative(),
  extendSemester: z.object({ start: date, end: date }).strict().optional(),
  syllabi: z.array(z.object({
    importKey: id,
    courseId: id.optional(),
    ...syllabusFileSchema,
    draft: syllabusDraftSchema
  }).strict()).max(24),
  timetable: z.object({
    useSemesterDates: z.boolean(),
    meetings: z.array(meetingSchema).max(300).refine(rows => new Set(rows.map(r => r.id)).size === rows.length, 'Rows must have unique IDs.')
  }).strict().optional(),
  preferences: studyPreferencesSchema.optional()
}).strict();
export const schemas: Record<ServiceName, z.ZodType> = {
  commitSemesterOnboarding: commitSemesterOnboardingSchema,
  extractTimetable:timetableFileSchema,previewTimetable:timetableSelectionSchema,confirmTimetable:timetableSelectionSchema,
  extractTimetableFeed:timetableFeedSchema,previewCalendarImport:calendarSourceSchema,confirmCalendarImport:calendarSelectionSchema,
  beginLmsImport:beginLmsSchema,getLmsReview:reviewLmsSchema,confirmLmsImport:confirmLmsSchema,
  listLmsWatches:z.object({}).strict(),updateLmsWatch:updateLmsWatchSchema,
  listConnections:z.object({}).strict(),connectOAuth:connectOAuthSchema,connectCalendarFeed:connectFeedSchema,
  configureConnection:configureConnectionSchema,disconnectConnection:connectionIdSchema,syncConnection:connectionIdSchema,
  syncConnections:syncConnectionsSchema,reviewConnectedCalendar:connectionIdSchema,reviewConnectedMail:connectionIdSchema,
  confirmConnectedMail:confirmMailSchema,saveSelectedClassEmail:selectedClassEmailSchema,
  inspectDocument:z.object({id,search:z.string().trim().max(200).optional(),offset:z.number().int().min(0).max(120000).optional(),includeDelivery:z.boolean().optional()}).strict(),
  confirmSyllabus:confirmSyllabusSchema,
  saveAssessmentGroup:groupInput,reportFlexibleAssessment:completionInput,saveTeachingException:exceptionInput,
  saveAcademicActivity:z.object({activity:activitySchema}),
  editAcademicActivity:editActivitySchema,
  attendAcademicOpportunity:z.object({activityId:id,date}).strict(),
  editCommitment:z.object({id,...eventFields}).refine(v=>Date.parse(v.end)>Date.parse(v.start),'End must follow start.'),
  removeCommitment:z.object({id}),
  addCommitment: commitmentInput,
  updateSemester: semesterSetup,
  listSemesters: z.object({}),
  createSemester: semesterSetup,
  selectSemester: z.object({id}),
  consolidateImportedCourse: consolidateCourseSchema,
  saveCourse: z.object({id:id.optional(),code:z.string().min(1).max(30),name:z.string().min(1).max(100),color:z.string().regex(/^#[0-9a-fA-F]{6}$/),difficulty:confidence,confidence,targetGrade:percent,currentGrade:percent.optional(),details:detailsSchema.optional()}),
  saveAssessment: z.object({id:id.optional(),courseId:id,title:z.string().min(1).max(150),dueDate:date,start:z.iso.datetime({offset:true}).optional(),end:z.iso.datetime({offset:true}).optional(),weightPercent:percent,estimatedStudyMinutes:minutes.nullable().optional(),planningKind:z.enum(['assignment','quiz','test','midterm','final']).nullable().optional(),preparationDays:preparationDays.nullable().optional(),deadlineStatus:z.enum(['stated','tentative']).optional()}).refine(v=>(!v.start&&!v.end)||(Boolean(v.start&&v.end)&&Date.parse(v.end!)>Date.parse(v.start!)),'Assessment end must follow start.'),
  saveDocument: z.object({id:id.optional(),courseId:id,title:z.string().min(1).max(150),filename:z.string().min(1).max(200).optional(),base64:z.string().max(14000000).regex(/^[A-Za-z0-9+/=\r\n]+$/).optional()}).refine(v=>!v.base64||!!v.filename),
  removeDocument: z.object({id}),
  getWorkloadOutlook:z.object({}).strict(),
  getStudyPreview:z.object({}).strict(),
  saveWorkload:saveWorkloadSchema,
  reportAssessmentWork:independentReportSchema,
  getStudentContext: z.object({}), getAcademicProgress: z.object({}),
  updateStudentProfile: z.object({ patch: z.object({ name: z.string().min(1).max(100).optional(), preferredSessionMinutes: z.number().int().min(5).max(240).optional(), studyPreference: z.enum(['morning','afternoon','evening']).optional() }).strict() }),
  importSyllabus: z.object({ ...syllabusFileSchema,useSemesterYear:z.boolean().optional(),manual:z.boolean().optional() }),
  generateSemesterPlan: range, getSchedule: range,
  logStudySession: studyReportSchema,
  submitCheckIn: z.object({ date, confidence: z.record(id,confidence), note: z.string().max(2000), reports: z.array(studyReportSchema).max(100) }),
  saveStudyPreferences:studyPreferencesSchema,
  updateAvailability: z.object({ availability: z.array(availabilityWindow).max(50), commitments: z.array(z.object({id,...eventFields,seriesId:id.optional()}).refine(v=>Date.parse(v.start)<Date.parse(v.end),'Commitment end must follow start.')).max(200).optional() }),
  recordGrade: z.object({ assessmentId: id, gradePercent: percent }),
  updateAcademicGoal: z.object({ goalId: id, targetGrade: percent.optional(), weeklyMinutes: minutes.optional(),studyWeekdays:weekdays.nullable().optional() }).refine(v=>v.targetGrade!==undefined||v.weeklyMinutes!==undefined||v.studyWeekdays!==undefined,'Specify a target, weekly minutes or study weekdays.'),
  previewScheduleChanges: z.object({ reason: z.string().min(1).max(500),intent:scheduleIntent.optional(),applyIfSimple:z.boolean().optional() }),
  previewStudyPlan: studyPlanSchema,
  extendStudyPlan: z.object({}).strict(),
  simulateScheduleChanges: z.object({ reason: z.string().min(1).max(500),intent:scheduleIntent.optional(),edits:z.array(z.discriminatedUnion('kind',[
    z.object({kind:z.literal('removeCommitment'),id}),
    z.object({kind:z.literal('editCommitment'),id,title:z.string().min(1).max(200),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true})}).refine(v=>Date.parse(v.end)>Date.parse(v.start)),
    z.object({kind:z.literal('availability'),availability:z.array(availabilityWindow).max(50)}),
    z.object({kind:z.literal('goalDays'),goalId:id,days:weekdays})
  ])).max(10).optional() }),
  previewCommitmentChange: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('add'), ...eventFields, applyIfUnchanged:z.boolean().optional(), recurrence:z.object({until:date,intervalWeeks:z.number().int().min(1).max(16).optional()}).strict().optional(),timeOff: z.boolean().optional(), workAhead: z.object({ sessionId: id, start: z.iso.datetime({offset:true}) }).strict().optional() }).strict(),
    z.object({ kind: z.literal('edit'), id, ...eventFields, applyIfUnchanged:z.boolean().optional() }).strict(),
    z.object({ kind: z.literal('remove'), id }).strict()
  ]).refine(v => v.kind === 'remove' || Date.parse(v.end) > Date.parse(v.start), 'End must be later than start.'),
  discardScheduleProposal: z.object({proposalId:id}).strict(),
  refreshScheduleProposal: z.object({proposalId:id}).strict(),
  applyScheduleChanges: z.object({ proposalId: id, approved: z.boolean() }),
  getDailyBriefing: z.object({ date }),
  setSimulatedClock: z.object({ now: z.iso.datetime({ offset: true }).nullable() }).strict(),
  createStudyBlock: z.object({
    date,
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    blockKind: z.enum(['general', 'dedicated']).optional(),
    courseId: id.optional(),
    assessmentId: id.optional(),
    title: z.string().trim().min(1).max(150).optional(),
    reserved: z.boolean().optional(),
    recurrence: z.object({ until: date, intervalWeeks: z.number().int().min(1).max(8).optional() }).strict().optional()
  }).strict().refine(v => Date.parse(v.end) > Date.parse(v.start), 'End must follow start.'),
  updateStudyBlock: z.object({
    sessionId: id,
    date: date.optional(),
    start: z.iso.datetime({ offset: true }).optional(),
    end: z.iso.datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().min(15).max(360).optional(),
    mode: z.enum(['timed', 'flexible']).optional(),
    blockKind: z.enum(['general', 'dedicated']).optional(),
    courseId: z.string().max(200).optional(),
    assessmentId: id.nullable().optional(),
    title: z.string().trim().min(1).max(150).optional(),
    reserved: z.boolean().optional()
  }).strict(),
  deleteStudyBlock: z.object({ sessionId: id, scope: z.enum(['one', 'series']).optional() }).strict(),
  getBlockRecommendations: z.object({ date, durationMinutes: z.number().int().min(15).max(720), excludeSessionId: id.optional() }).strict(),
  getLearningGuidance: z.object({ date: date.optional() }).strict(),
  respondToLearning: z.object({ key: z.string().min(1).max(500), action: z.enum(['done', 'dismissed', 'later', 'restore']) }).strict(),
  getAiAssistConfig: z.object({}).strict(),
  saveAiAssistConfig: z.object({
    enabled: z.boolean(),
    provider: z.enum(['openai', 'gemini', 'openrouter', 'clod', 'custom']),
    baseUrl: z.string().max(300).optional(),
    model: z.string().max(120).optional(),
    apiKey: z.string().max(500).optional(),
    clearKey: z.boolean().optional(),
  }).strict(),
  assistSyllabusQuestion: z.object({
    field: z.enum(['date', 'weight', 'courseCode', 'courseName']),
    question: z.string().min(1).max(300),
    entity: z.string().min(1).max(200),
    semester: z.object({ label: z.string().min(1).max(100), start: date, end: date }).strict(),
    candidates: z.array(z.object({ value: z.string().max(200), label: z.string().max(200) }).strict()).max(10),
    passages: z.array(z.string().max(2000)).max(10),
  }).strict()
};
