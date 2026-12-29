import { formatWallRange } from './presentationDates';
import { activityLabels, classKinds, isClassKind } from './academicCalendar';
import {
  resolveCourseIdentity,
  semanticCourseBucketKey,
  type CourseIdentityCandidate,
  type CourseIdentityMatchKind
} from './courseIdentity';
import { resolutionTasks, type ResolutionTask } from './syllabusResolution';
import { academicTitleKey, reviewedSemesterBounds, reviewIssues } from './syllabusReview';
import { timetableCodeKey, timetableMeetingKey, type TimetableExtraction, type TimetableMeeting } from './timetable';
import type {
  Availability,
  Course,
  DraftActivity,
  LocalDate,
  SourceEvidence,
  StudentContext,
  StudentProfile,
  SyllabusDraft,
  SyllabusResult
} from './types';

export type OnboardingStage = 'semester' | 'timetable' | 'syllabi' | 'review' | 'preferences';
export type ClassConflictChoice = 'timetable' | 'syllabus' | 'both';

export interface DraftTimetableSource {
  id: string;
  filename: string;
  status: 'reading' | 'ready' | 'error';
  error?: string;
  extraction?: TimetableExtraction;
}

export interface DraftSyllabusSource {
  id: string;
  filename: string;
  status: 'reading' | 'ready' | 'error';
  error?: string;
  preview?: SyllabusResult;
  draft?: SyllabusDraft;
  acceptedBounds?: { start: LocalDate; end: LocalDate };
}

export interface UnifiedOnboardingPreferences {
  hoursPreset: 'later' | 'afternoons' | 'evenings' | 'mornings';
  studyHours?: Availability[];
  weeklyMinutes: number;
  studyPreference: StudentProfile['studyPreference'];
  skipped?: boolean;
}

export interface UnifiedDraftSnapshot {
  semesterId: string;
  stage: OnboardingStage;
  semesterConfirmed?: boolean;
  useSemesterYear: boolean;
  timetableSources: DraftTimetableSource[];
  timetableMeetings: TimetableMeeting[];
  timetableSourceByMeetingId: Record<string, string>;
  useSemesterDatesForTimetable: boolean;
  syllabusSources: DraftSyllabusSource[];
  conflictResolutions: Record<string, ClassConflictChoice>;
  preferences?: UnifiedOnboardingPreferences;
}

export interface ClassConflict {
  id: string;
  courseKey: string;
  courseLabel: string;
  syllabusSourceId: string;
  syllabusActivityIndex: number;
  syllabusActivity: DraftActivity;
  timetableMeetings: TimetableMeeting[];
  timetableMeetingIds: string[];
  reason: string;
  resolution?: ClassConflictChoice;
}

export interface EffectiveClassBlock {
  id: string;
  courseKey: string;
  courseCode: string;
  title: string;
  kind: (typeof classKinds)[number];
  section?: string;
  location?: string;
  day: number;
  startTime: string;
  endTime: string;
  startDate: LocalDate;
  endDate: LocalDate;
  source: 'timetable' | 'syllabus' | 'reconciled';
  timetableMeetingId?: string;
  syllabusSourceId?: string;
  syllabusActivityIndex?: number;
  needsReview?: boolean;
}

export interface UnifiedCourse {
  key: string;
  code: string;
  name: string;
  existingCourseId?: string;
  identityResolution?: CourseIdentityMatchKind;
  sources: Array<'timetable' | 'syllabus' | 'manual' | 'existing'>;
  syllabusSourceIds: string[];
  timetableMeetingIds: string[];
  classes: EffectiveClassBlock[];
  conflicts: ClassConflict[];
  assessmentsCount: number;
  datedAssessmentsCount: number;
  undatedCount: number;
  contactsCount: number;
  exceptionsCount: number;
  blockerCount: number;
  status: 'reading' | 'ready' | 'attention' | 'error';
}

export type UnifiedReviewItem =
  | {
      id: string;
      kind: 'class-conflict';
      priority: number;
      required: true;
      courseKey: string;
      courseLabel: string;
      conflict: ClassConflict;
    }
  | {
      id: string;
      kind: 'timetable-meeting';
      priority: number;
      required: true;
      courseKey: string;
      courseLabel: string;
      meeting: TimetableMeeting;
      reason: string;
    }
  | {
      id: string;
      kind: 'class-overlap';
      priority: number;
      required: true;
      courseKey: string;
      courseLabel: string;
      message: string;
      blocks: [EffectiveClassBlock, EffectiveClassBlock];
    }
  | {
      id: string;
      kind: 'semester-bounds';
      priority: number;
      required: true;
      courseKey: string;
      courseLabel: string;
      syllabusSourceId: string;
      offeredBounds: { start: LocalDate; end: LocalDate };
      message: string;
    }
  | {
      id: string;
      kind: 'syllabus-question';
      priority: number;
      required: boolean;
      courseKey: string;
      courseLabel: string;
      syllabusSourceId: string;
      task: ResolutionTask;
      deadlineMeetings?: DraftActivity[];
    }
  | {
      id: string;
      kind: 'syllabus-blocker';
      priority: number;
      required: true;
      courseKey: string;
      courseLabel: string;
      syllabusSourceId: string;
      message: string;
    };

export interface ReconciledSemesterDraft {
  courses: UnifiedCourse[];
  conflicts: ClassConflict[];
  overlaps: Array<{ id: string; message: string; blocks: [EffectiveClassBlock, EffectiveClassBlock] }>;
  reviewItems: UnifiedReviewItem[];
  requiredItems: UnifiedReviewItem[];
  optionalItems: UnifiedReviewItem[];
  effectiveClasses: EffectiveClassBlock[];
  needsTimetableDateConfirmation: boolean;
  extendedBounds?: { start: LocalDate; end: LocalDate };
  reconciledSyllabusActivityKeys: Set<string>;
  excludedTimetableMeetingIds: Set<string>;
  confirmedSyllabusActivityKeys: Set<string>;
  hasReading: boolean;
  hasErrors: boolean;
  canCommit: boolean;
}

export interface CommitSemesterOnboardingInput {
  semesterId: string;
  sourceRevision: number;
  extendSemester?: { start: LocalDate; end: LocalDate };
  syllabi: Array<{
    importKey: string;
    filename: string;
    pdfBase64: string;
    courseId?: string;
    draft: SyllabusDraft;
  }>;
  timetable?: {
    useSemesterDates: boolean;
    meetings: TimetableMeeting[];
  };
  preferences?: {
    profile: Pick<
      StudentProfile,
      | 'name'
      | 'preferredSessionMinutes'
      | 'studyPreference'
      | 'classGapStudy'
      | 'studyWorkload'
      | 'studyPlanning'
      | 'workSchedule'
    >;
    availability: Availability[];
  };
}

export interface CommitSemesterOnboardingResult {
  courseIds: string[];
  syllabiSaved: number;
  syllabiReused: number;
  meetingsChanged: number;
  preferencesSaved: boolean;
}

const sectionKey = (value?: string) => value?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || '';
const sectionMatches = (a?: string, b?: string) => !a || !b || sectionKey(a) === sectionKey(b);
const kindMatches = (a: DraftActivity['kind'], b: TimetableMeeting['kind']) => a === b || a === 'class' || b === 'class';
const activityKey = (syllabusSourceId: string, index: number) => `${syllabusSourceId}:${index}`;

export const hasDraftClassTimes = (row: DraftActivity): boolean =>
  !!(
    row.schedule?.weekdays.length &&
    row.schedule.startDate &&
    row.schedule.endDate &&
    row.schedule.startTime &&
    row.schedule.endTime &&
    row.schedule.startTime < row.schedule.endTime
  );

export function sanitizeDraftActivitiesForCommit(draft: SyllabusDraft): SyllabusDraft {
  return {
    ...draft,
    activities: draft.activities?.map(row =>
      isClassKind(row.kind) && !hasDraftClassTimes(row)
        ? { ...row, schedule: undefined, confirmed: false }
        : row
    )
  };
}

/** Deduplicate incoming timetable meetings against existing meetings in the unified draft. */
export function mergeTimetableMeetings(
  existing: TimetableMeeting[],
  incoming: TimetableMeeting[]
): { meetings: TimetableMeeting[]; duplicateCount: number } {
  const result = [...existing];
  let duplicateCount = 0;
  for (const row of incoming) {
    if (result.some(prev => prev.id === row.id)) {
      duplicateCount++;
      continue;
    }
    const duplicate =
      row.include &&
      result.some(
        prev =>
          prev.include &&
          timetableMeetingKey(prev) === timetableMeetingKey(row) &&
          (prev.location?.toLowerCase() || '') === (row.location?.toLowerCase() || '')
      );
    if (duplicate) {
      duplicateCount++;
      continue;
    }
    if (result.length >= 300) break;
    result.push(row);
  }
  return { meetings: result, duplicateCount };
}

/** Check whether a newly extracted syllabus duplicates an already-loaded syllabus in the draft. */
export function findDuplicateSyllabus(
  existing: DraftSyllabusSource[],
  importKey: string | undefined,
  ignoreId?: string
): DraftSyllabusSource | undefined {
  if (!importKey) return undefined;
  return existing.find(item => item.id !== ignoreId && item.preview?.importKey === importKey);
}

function timetableMeetingProblem(row: TimetableMeeting, semester: Pick<StudentContext['semester'], 'start' | 'end'>): string | undefined {
  if (!row.include) return undefined;
  if (row.issues.length > 0 && !row.reviewed) {
    return row.issues[0] || 'Check this class against your timetable source.';
  }
  const code = timetableCodeKey(row.code);
  if (!code && !row.courseId) {
    return 'Enter the course code for this class.';
  }
  const asynchronous = /\basynchronous\b/i.test(row.delivery || '') && !row.start && !row.end;
  if (!asynchronous) {
    if (!row.day || !row.start || !row.end || row.start >= row.end) {
      return 'Check the weekday and start/end times for this class.';
    }
    const start = row.recurrence?.start || semester.start;
    const end = row.recurrence?.end || semester.end;
    if (start > semester.end || end < semester.start || start > end) {
      return 'Class dates fall outside the selected semester.';
    }
  }
  return undefined;
}

function formatDayShort(day: number): string {
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][day - 1] || `Day ${day}`;
}

export function formatTimetableSummary(meetings: TimetableMeeting[]): string {
  return meetings
    .map(m => {
      const when = m.day && m.start && m.end ? `${formatDayShort(m.day)} ${formatWallRange(m.start, m.end)}` : 'time unknown';
      return [activityLabels[m.kind], m.section, when, m.location].filter(Boolean).join(' · ');
    })
    .join('; ');
}

export function formatSyllabusClassSummary(activity: DraftActivity): string {
  const when = hasDraftClassTimes(activity) && activity.schedule
    ? `${activity.schedule.weekdays.map(formatDayShort).join('/')} ${formatWallRange(activity.schedule.startTime, activity.schedule.endTime)}`
    : 'time unknown';
  return [activity.title || activityLabels[activity.kind], activity.section, when, activity.location].filter(Boolean).join(' · ');
}

function syllabusActivityMatchesTimetable(activity: DraftActivity, meetings: TimetableMeeting[]): boolean {
  if (!hasDraftClassTimes(activity) || !activity.schedule) return false;
  const { weekdays, startTime, endTime } = activity.schedule;
  return weekdays.every(day =>
    meetings.some(
      m =>
        m.include &&
        kindMatches(activity.kind, m.kind) &&
        sectionMatches(activity.section, m.section) &&
        m.day === day &&
        m.start === startTime &&
        m.end === endTime
    )
  );
}

/**
 * Pure deterministic reconciliation of the unified semester draft.
 * Combines timetable meetings and syllabus extractions regardless of upload order,
 * merges matching courses by normalized code, auto-reconciles matching class times,
 * surfaces genuine conflicts with dual evidence, and produces one prioritized review list.
 */
export function reconcileSemesterDraft(
  draft: UnifiedDraftSnapshot,
  semester: StudentContext['semester'],
  existingCourses: Course[] = [],
  savedImportKeys: string[] = []
): ReconciledSemesterDraft {
  // Group syllabi and timetable meetings into unified course buckets using
  // formatting normalization AND semantic course identity resolution
  // (subject aliases, cross-listed codes, and title fallback when a code is missing).
  type Bucket = {
    key: string;
    code: string;
    name: string;
    crossListedCodes: Set<string>;
    identityResolution?: CourseIdentityMatchKind;
    existingCourse?: Course;
    sources: Set<'timetable' | 'syllabus' | 'manual' | 'existing'>;
    syllabi: DraftSyllabusSource[];
    meetings: TimetableMeeting[];
  };
  const buckets = new Map<string, Bucket>();

  const findMatchingExistingCourse = (candidate: CourseIdentityCandidate): { course?: Course; matchKind?: CourseIdentityMatchKind } => {
    const matches = existingCourses
      .map(c => ({
        course: c,
        match: resolveCourseIdentity(
          { code: c.code, name: c.name, crossListedCodes: c.details?.crossListedCodes },
          candidate
        )
      }))
      .filter(entry => entry.match.matched);
    if (matches.length === 1) return { course: matches[0].course, matchKind: matches[0].match.kind };
    const exact = matches.filter(m => m.match.kind === 'exact-format');
    if (exact.length === 1) return { course: exact[0].course, matchKind: 'exact-format' };
    return {};
  };

  const findMatchingBucket = (candidate: CourseIdentityCandidate): { bucket?: Bucket; matchKind?: CourseIdentityMatchKind } => {
    const matches: Array<{ bucket: Bucket; kind: CourseIdentityMatchKind }> = [];
    for (const bucket of buckets.values()) {
      const m = resolveCourseIdentity(
        { code: bucket.code, name: bucket.name, crossListedCodes: [...bucket.crossListedCodes] },
        candidate
      );
      if (m.matched) matches.push({ bucket, kind: m.kind });
    }
    if (matches.length === 1) return { bucket: matches[0].bucket, matchKind: matches[0].kind };
    const exact = matches.filter(m => m.kind === 'exact-format');
    if (exact.length === 1) return { bucket: exact[0].bucket, matchKind: 'exact-format' };
    return {};
  };

  const getOrCreateBucket = (
    fallbackKey: string,
    code: string,
    name: string,
    crossListedCodes: string[] = []
  ): Bucket => {
    const candidate: CourseIdentityCandidate = { code, name, crossListedCodes };
    const found = findMatchingBucket(candidate);
    let bucket = found.bucket;
    if (!bucket) {
      const existingMatch = findMatchingExistingCourse(candidate);
      const existingCourse = existingMatch.course;
      const key = semanticCourseBucketKey(existingCourse?.code || code) || fallbackKey;
      bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          key,
          code: existingCourse?.code || code,
          name: existingCourse?.name || name,
          crossListedCodes: new Set([...(existingCourse?.details?.crossListedCodes ?? []), ...crossListedCodes]),
          identityResolution: existingMatch.matchKind,
          existingCourse,
          sources: new Set(existingCourse ? ['existing'] : []),
          syllabi: [],
          meetings: []
        };
        buckets.set(key, bucket);
      }
    } else {
      if (found.matchKind && (!bucket.identityResolution || bucket.identityResolution === 'exact-format')) {
        bucket.identityResolution = found.matchKind;
      }
      if (!bucket.code && code) bucket.code = code;
      for (const cl of crossListedCodes) bucket.crossListedCodes.add(cl);
      // Prefer a real descriptive course name over a placeholder code-as-name.
      if (name && (!bucket.name || timetableCodeKey(bucket.name) === timetableCodeKey(bucket.code))) {
        if (timetableCodeKey(name) !== timetableCodeKey(bucket.code) || !bucket.name) {
          bucket.name = name;
        }
      }
    }
    return bucket;
  };

  for (const syn of draft.syllabusSources) {
    if (syn.status === 'error' || !syn.draft) continue;
    const rawCode = syn.draft.courseCode?.trim() || '';
    const bucket = getOrCreateBucket(
      `syllabus:${syn.id}`,
      rawCode,
      syn.draft.courseName?.trim() || '',
      syn.draft.details?.crossListedCodes ?? []
    );
    bucket.sources.add('syllabus');
    bucket.syllabi.push(syn);
  }

  for (const meeting of draft.timetableMeetings) {
    if (!meeting.include) continue;
    const matchedCourse = meeting.courseId ? existingCourses.find(c => c.id === meeting.courseId) : undefined;
    const rawCode = matchedCourse?.code || meeting.code.trim();
    const bucket = getOrCreateBucket(
      `meeting:${meeting.id}`,
      rawCode,
      matchedCourse?.name || meeting.name?.trim() || rawCode,
      matchedCourse?.details?.crossListedCodes ?? []
    );
    bucket.sources.add(meeting.id.startsWith('manual:') ? 'manual' : 'timetable');
    bucket.meetings.push(meeting);
  }

  const conflicts: ClassConflict[] = [];
  const reviewItems: UnifiedReviewItem[] = [];
  const effectiveClasses: EffectiveClassBlock[] = [];
  const reconciledSyllabusActivityKeys = new Set<string>();
  const excludedTimetableMeetingIds = new Set<string>();
  const confirmedSyllabusActivityKeys = new Set<string>();
  let extendedStart = semester.start;
  let extendedEnd = semester.end;

  // Track all codes used by other syllabus entries (for duplicate syllabus detection).
  const syllabusCodeCounts = new Map<string, number>();
  for (const syn of draft.syllabusSources) {
    if (syn.status === 'error' || !syn.draft?.courseCode) continue;
    const k = timetableCodeKey(syn.draft.courseCode);
    if (k) syllabusCodeCounts.set(k, (syllabusCodeCounts.get(k) || 0) + 1);
  }

  const courses: UnifiedCourse[] = [];

  for (const bucket of buckets.values()) {
    const courseLabel = [bucket.code, bucket.name && timetableCodeKey(bucket.name) !== timetableCodeKey(bucket.code) ? bucket.name : '']
      .filter(Boolean)
      .join(' · ') || 'Untitled course';
    const courseConflicts: ClassConflict[] = [];
    const courseClasses: EffectiveClassBlock[] = [];
    let blockerCount = 0;

    // 1. Reconcile timetable meetings vs syllabus class activities for this unified course.
    const includedMeetings = bucket.meetings.filter(m => m.include);
    const timedMeetings = includedMeetings.filter(m => m.day && m.start && m.end && m.start < m.end);

    for (const syn of bucket.syllabi) {
      if (!syn.draft) continue;
      const activities = syn.draft.activities || [];
      activities.forEach((act, index) => {
        if (act.include === false || !isClassKind(act.kind) || act.optional) return;
        const aKey = activityKey(syn.id, index);
        const sameKindSameSection = timedMeetings.filter(
          m => kindMatches(act.kind, m.kind) && sectionMatches(act.section, m.section)
        );
        const sameKindAnySection = timedMeetings.filter(m => kindMatches(act.kind, m.kind));

        if (!hasDraftClassTimes(act)) {
          // Syllabus mentions a class without times; if timetable supplies it, auto-reconcile!
          if (sameKindSameSection.length > 0 || sameKindAnySection.length > 0) {
            reconciledSyllabusActivityKeys.add(aKey);
          }
          return;
        }

        if (sameKindSameSection.length > 0 && syllabusActivityMatchesTimetable(act, sameKindSameSection)) {
          // Both sources agree on day & time! Auto-reconcile silently.
          reconciledSyllabusActivityKeys.add(aKey);
          return;
        }

        const conflictingMeetings = sameKindSameSection.length > 0 ? sameKindSameSection : sameKindAnySection;
        if (conflictingMeetings.length > 0) {
          // Genuine conflict between timetable and syllabus class times!
          const conflictId = `conflict:${bucket.key}:${syn.id}:${index}`;
          const resolution = draft.conflictResolutions[conflictId];
          const sectionDiff =
            sameKindSameSection.length === 0 &&
            act.section &&
            conflictingMeetings.some(m => m.section && sectionKey(m.section) !== sectionKey(act.section));
          const reason = sectionDiff
            ? `Your timetable lists ${formatTimetableSummary(conflictingMeetings)}, while the syllabus lists ${formatSyllabusClassSummary(act)}.`
            : `Your timetable and syllabus disagree on ${activityLabels[act.kind].toLowerCase()} times.`;
          const conflict: ClassConflict = {
            id: conflictId,
            courseKey: bucket.key,
            courseLabel,
            syllabusSourceId: syn.id,
            syllabusActivityIndex: index,
            syllabusActivity: act,
            timetableMeetings: conflictingMeetings,
            timetableMeetingIds: conflictingMeetings.map(m => m.id),
            reason,
            resolution
          };
          conflicts.push(conflict);
          courseConflicts.push(conflict);

          if (resolution === 'timetable') {
            reconciledSyllabusActivityKeys.add(aKey);
          } else if (resolution === 'syllabus') {
            confirmedSyllabusActivityKeys.add(aKey);
            for (const m of conflictingMeetings) excludedTimetableMeetingIds.add(m.id);
          } else if (resolution === 'both') {
            confirmedSyllabusActivityKeys.add(aKey);
          } else {
            blockerCount++;
            reviewItems.push({
              id: conflictId,
              kind: 'class-conflict',
              priority: 20,
              required: true,
              courseKey: bucket.key,
              courseLabel,
              conflict
            });
          }
          return;
        }

        // Syllabus-only class with explicit times (no conflicting timetable meeting).
        // If already confirmed or sole section with explicit times, include in preview.
        if (act.confirmed && act.schedule) {
          confirmedSyllabusActivityKeys.add(aKey);
        }
      });
    }

    // 2. Check timetable meetings for OCR/grid/missing-field uncertainties & build effective blocks.
    for (const meeting of includedMeetings) {
      if (excludedTimetableMeetingIds.has(meeting.id)) continue;
      const problem = timetableMeetingProblem(meeting, semester);
      if (problem) {
        blockerCount++;
        reviewItems.push({
          id: `timetable:${meeting.id}`,
          kind: 'timetable-meeting',
          priority: !timetableCodeKey(meeting.code) ? 10 : 30,
          required: true,
          courseKey: bucket.key,
          courseLabel,
          meeting,
          reason: problem
        });
      }
      if (meeting.day && meeting.start && meeting.end && meeting.start < meeting.end) {
        const block: EffectiveClassBlock = {
          id: `tt:${meeting.id}`,
          courseKey: bucket.key,
          courseCode: bucket.code || meeting.code || 'Course',
          title: `${bucket.code || meeting.code || 'Course'} ${activityLabels[meeting.kind]}`,
          kind: meeting.kind,
          section: meeting.section,
          location: meeting.location,
          day: meeting.day,
          startTime: meeting.start,
          endTime: meeting.end,
          startDate: meeting.recurrence?.start && meeting.recurrence.start > semester.start ? meeting.recurrence.start : semester.start,
          endDate: meeting.recurrence?.end && meeting.recurrence.end < semester.end ? meeting.recurrence.end : semester.end,
          source: bucket.syllabi.length > 0 ? 'reconciled' : 'timetable',
          timetableMeetingId: meeting.id,
          needsReview: !!problem
        };
        courseClasses.push(block);
        effectiveClasses.push(block);
      }
    }

    // 3. Add non-superseded syllabus classes to effective blocks & check syllabus resolution tasks.
    let assessmentsCount = 0;
    let datedAssessmentsCount = 0;
    let undatedCount = 0;
    let contactsCount = 0;
    let exceptionsCount = 0;

    for (const syn of bucket.syllabi) {
      if (!syn.draft) continue;
      const alreadySaved = !!(syn.preview?.importKey && savedImportKeys.includes(syn.preview.importKey));
      const clean = sanitizeDraftActivitiesForCommit(syn.draft);
      const effectiveDraft: SyllabusDraft = {
        ...clean,
        activities: clean.activities?.map((act, idx) => {
          const aKey = activityKey(syn.id, idx);
          if (reconciledSyllabusActivityKeys.has(aKey)) return { ...act, include: false, confirmed: false };
          if (confirmedSyllabusActivityKeys.has(aKey)) return { ...act, confirmed: true };
          return act;
        })
      };

      const includedAssessments = effectiveDraft.assessments.filter(a => a.include !== false);
      assessmentsCount += includedAssessments.length;
      datedAssessmentsCount += includedAssessments.filter(a => a.dueDate && !a.aggregate && !a.optional).length;
      undatedCount += includedAssessments.filter(a => !a.dueDate && !a.aggregate && !a.optional).length;
      contactsCount += effectiveDraft.details?.people?.length || 0;
      exceptionsCount += effectiveDraft.exceptions?.length || 0;

      // Add syllabus-only timed classes to effective blocks.
      (effectiveDraft.activities || []).forEach((act, idx) => {
        if (act.include === false || !isClassKind(act.kind) || act.optional) return;
        if (!hasDraftClassTimes(act) || !act.schedule) return;
        for (const day of act.schedule.weekdays) {
          const block: EffectiveClassBlock = {
            id: `syl:${syn.id}:${idx}:${day}`,
            courseKey: bucket.key,
            courseCode: bucket.code || effectiveDraft.courseCode || 'Course',
            title: act.title || `${bucket.code || 'Course'} ${activityLabels[act.kind]}`,
            kind: act.kind,
            section: act.section,
            location: act.location,
            day,
            startTime: act.schedule.startTime,
            endTime: act.schedule.endTime,
            startDate: act.schedule.startDate,
            endDate: act.schedule.endDate,
            source: 'syllabus',
            syllabusSourceId: syn.id,
            syllabusActivityIndex: idx,
            needsReview: !act.confirmed
          };
          courseClasses.push(block);
          effectiveClasses.push(block);
        }
      });

      if (alreadySaved) continue;

      const offeredBounds = reviewedSemesterBounds(effectiveDraft, semester);
      const accepted =
        offeredBounds &&
        syn.acceptedBounds?.start === offeredBounds.start &&
        syn.acceptedBounds?.end === offeredBounds.end
          ? syn.acceptedBounds
          : undefined;
      if (accepted) {
        if (accepted.start < extendedStart) extendedStart = accepted.start;
        if (accepted.end > extendedEnd) extendedEnd = accepted.end;
      }
      const effectiveTerm = { ...semester, ...accepted };

      if (offeredBounds && !accepted) {
        blockerCount++;
        reviewItems.push({
          id: `bounds:${syn.id}`,
          kind: 'semester-bounds',
          priority: 35,
          required: true,
          courseKey: bucket.key,
          courseLabel,
          syllabusSourceId: syn.id,
          offeredBounds,
          message: `Confirmed classes run ${offeredBounds.start} to ${offeredBounds.end} (outside ${semester.start}–${semester.end}).`
        });
      }

      // Only flag duplicate course codes against OTHER syllabi (never against the timetable for the same course!).
      const otherSyllabusCodes = draft.syllabusSources.flatMap(other =>
        other.id !== syn.id && other.status !== 'error' && other.draft?.courseCode ? [other.draft.courseCode] : []
      );
      const deadlineMeetings: DraftActivity[] = [...(effectiveDraft.activities ?? [])];
      for (const block of courseClasses) {
        if (!block.timetableMeetingId || block.needsReview) continue;
        const meeting = includedMeetings.find(item => item.id === block.timetableMeetingId);
        if (!draft.useSemesterDatesForTimetable && (!meeting?.recurrence?.start || !meeting.recurrence.end)) continue;
        deadlineMeetings.push({title:block.title, kind:block.kind, optional:false, confirmed:true, section:block.section,
          schedule:{weekdays:[block.day], startTime:block.startTime, endTime:block.endTime, startDate:block.startDate, endDate:block.endDate}});
      }
      const tasks = resolutionTasks(effectiveDraft, effectiveTerm, otherSyllabusCodes, false, deadlineMeetings);
      for (const task of tasks) {
        if (task.required) blockerCount++;
        const priority =
          task.field === 'courseCode' || task.field === 'courseName'
            ? 10
            : task.field === 'date' && task.required
              ? 39
              : task.required
              ? 40
              : 80;
        reviewItems.push({
          id: `syllabus:${syn.id}:${task.id}`,
          kind: 'syllabus-question',
          priority,
          required: task.required,
          courseKey: bucket.key,
          courseLabel,
          syllabusSourceId: syn.id,
          task,
          deadlineMeetings: task.field === 'date' && effectiveDraft.assessments[task.index!]?.relativeDeadline ? deadlineMeetings : undefined
        });
      }

      const taskMessages = new Set(tasks.map(t => t.field));
      for (const issue of reviewIssues(effectiveDraft, { semester: effectiveTerm })) {
        if (!issue.blocking) continue;
        // Avoid duplicating issues already represented by structured resolutionTasks or semester-bounds.
        if (issue.message.includes('outside the selected semester') && (taskMessages.has('date') || offeredBounds)) continue;
        if (issue.message.includes('extend the semester during import') && offeredBounds) continue;
        if (issue.message.includes('choose a deadline or weight') && (taskMessages.has('date') || taskMessages.has('weight') || taskMessages.has('conflict'))) continue;
        if (issue.message.toLowerCase().includes('duplicate assessment') && taskMessages.has('duplicate')) continue;
        if (issue.message.includes('select an included group') && taskMessages.has('group')) continue;
        if (issue.message.includes('groups cannot have individual deadlines') && taskMessages.has('date')) continue;
        blockerCount++;
        reviewItems.push({
          id: `blocker:${syn.id}:${academicTitleKey(issue.message)}`,
          kind: 'syllabus-blocker',
          priority: 50,
          required: true,
          courseKey: bucket.key,
          courseLabel,
          syllabusSourceId: syn.id,
          message: issue.message
        });
      }
    }

    courses.push({
      key: bucket.key,
      code: bucket.code,
      name: bucket.name,
      existingCourseId: bucket.existingCourse?.id,
      identityResolution: bucket.identityResolution,
      sources: [...bucket.sources],
      syllabusSourceIds: bucket.syllabi.map(s => s.id),
      timetableMeetingIds: includedMeetings.filter(m => !excludedTimetableMeetingIds.has(m.id)).map(m => m.id),
      classes: courseClasses,
      conflicts: courseConflicts,
      assessmentsCount,
      datedAssessmentsCount,
      undatedCount,
      contactsCount,
      exceptionsCount,
      blockerCount,
      status: blockerCount > 0 ? 'attention' : 'ready'
    });
  }

  // 4. Detect overlapping effective class blocks across all included classes.
  const overlaps: Array<{ id: string; message: string; blocks: [EffectiveClassBlock, EffectiveClassBlock] }> = [];
  const seenOverlapPairs = new Set<string>();
  for (let i = 0; i < effectiveClasses.length; i++) {
    for (let j = i + 1; j < effectiveClasses.length; j++) {
      const a = effectiveClasses[i];
      const b = effectiveClasses[j];
      if (a.day !== b.day) continue;
      if (a.startTime >= b.endTime || b.startTime >= a.endTime) continue;
      if (a.startDate > b.endDate || b.startDate > a.endDate) continue;
      // Skip if both are unconfirmed syllabus classes (they won't block calendar until confirmed).
      if (a.source === 'syllabus' && a.needsReview && b.source === 'syllabus' && b.needsReview) continue;
      const pairKey = [a.id, b.id].sort().join('|');
      if (seenOverlapPairs.has(pairKey)) continue;
      seenOverlapPairs.add(pairKey);
      const message = `${a.title} (${formatDayShort(a.day)} ${a.startTime}–${a.endTime}) overlaps ${b.title} (${formatDayShort(b.day)} ${b.startTime}–${b.endTime}).`;
      overlaps.push({ id: `overlap:${pairKey}`, message, blocks: [a, b] });
      reviewItems.push({
        id: `overlap:${pairKey}`,
        kind: 'class-overlap',
        priority: 25,
        required: true,
        courseKey: a.courseKey,
        courseLabel: `${a.courseCode} & ${b.courseCode}`,
        message,
        blocks: [a, b]
      });
    }
  }

  const activeTimetableMeetings = draft.timetableMeetings.filter(
    m => m.include && !excludedTimetableMeetingIds.has(m.id)
  );
  const needsTimetableDateConfirmation = activeTimetableMeetings.some(
    row => !row.recurrence?.end && (!/\basynchronous\b/i.test(row.delivery || '') || !!row.start)
  );

  reviewItems.sort((a, b) => a.priority - b.priority);
  const requiredItems = reviewItems.filter(item => item.required);
  const optionalItems = reviewItems.filter(item => !item.required);

  const hasReading =
    draft.timetableSources.some(f => f.status === 'reading') ||
    draft.syllabusSources.some(f => f.status === 'reading');
  const hasErrors =
    draft.timetableSources.some(f => f.status === 'error') ||
    draft.syllabusSources.some(f => f.status === 'error');
  const extendedBounds =
    extendedStart !== semester.start || extendedEnd !== semester.end
      ? { start: extendedStart, end: extendedEnd }
      : undefined;

  const canCommit =
    !hasReading &&
    requiredItems.length === 0 &&
    (!needsTimetableDateConfirmation || draft.useSemesterDatesForTimetable);

  return {
    courses,
    conflicts,
    overlaps,
    reviewItems,
    requiredItems,
    optionalItems,
    effectiveClasses,
    needsTimetableDateConfirmation,
    extendedBounds,
    reconciledSyllabusActivityKeys,
    excludedTimetableMeetingIds,
    confirmedSyllabusActivityKeys,
    hasReading,
    hasErrors,
    canCommit
  };
}

/**
 * Produces the exact sanitized syllabus drafts and timetable meetings ready for `commitSemesterOnboarding`.
 */
export function prepareUnifiedCommitData(
  draft: UnifiedDraftSnapshot,
  reconciled: ReconciledSemesterDraft,
  existingCourses: Course[] = []
): {
  syllabi: Array<{
    syllabusSourceId: string;
    importKey: string;
    filename: string;
    courseId?: string;
    draft: SyllabusDraft;
  }>;
  timetableMeetings: TimetableMeeting[];
  extendSemester?: { start: LocalDate; end: LocalDate };
} {
  const findExisting = (code?: string | null, name?: string | null, crossListedCodes?: string[]) => {
    const matches = existingCourses.filter(c =>
      resolveCourseIdentity(
        { code: c.code, name: c.name, crossListedCodes: c.details?.crossListedCodes },
        { code, name, crossListedCodes }
      ).matched
    );
    return matches.length === 1 ? matches[0] : undefined;
  };

  // Map each timetable meeting ID to the unified course's canonical code so semantically
  // reconciled courses (e.g. COMPSCI 3DB3 <-> CS 3DB3, or cross-listed POTH 305 <-> PSYC 305)
  // attach to the exact same course record at commit time.
  const canonicalCodeByMeetingId = new Map<string, string>();
  for (const course of reconciled.courses) {
    if (!course.code) continue;
    for (const meetingId of course.timetableMeetingIds) {
      canonicalCodeByMeetingId.set(meetingId, course.code);
    }
  }

  const syllabi = draft.syllabusSources
    .filter(s => s.status === 'ready' && s.preview?.importKey && s.draft)
    .map(syn => {
      const clean = sanitizeDraftActivitiesForCommit(syn.draft!);
      const activities = clean.activities?.map((act, idx) => {
        const aKey = activityKey(syn.id, idx);
        if (reconciled.reconciledSyllabusActivityKeys.has(aKey)) {
          return { ...act, include: false, confirmed: false };
        }
        if (reconciled.confirmedSyllabusActivityKeys.has(aKey)) {
          return { ...act, confirmed: true };
        }
        return act;
      });
      const includedAssessments = clean.assessments.filter(a => a.include !== false);
      const includedActivities = (activities || []).filter(a => a.include !== false);
      const matched = findExisting(clean.courseCode, clean.courseName, clean.details?.crossListedCodes);
      return {
        syllabusSourceId: syn.id,
        importKey: syn.preview!.importKey!,
        filename: syn.filename,
        courseId: matched?.id,
        draft: {
          ...clean,
          assessments: includedAssessments,
          activities: includedActivities
        }
      };
    });

  const timetableMeetings = draft.timetableMeetings
    .filter(m => m.include && !reconciled.excludedTimetableMeetingIds.has(m.id))
    .map(m => {
      const canonical = canonicalCodeByMeetingId.get(m.id);
      return canonical ? { ...m, code: canonical } : { ...m };
    });

  return {
    syllabi,
    timetableMeetings,
    extendSemester: reconciled.extendedBounds
  };
}

export function evidenceForConflict(conflict: ClassConflict): {
  timetableEvidence: SourceEvidence[];
  syllabusEvidence: SourceEvidence[];
} {
  return {
    timetableEvidence: conflict.timetableMeetings.flatMap(m => (m.evidence ? [m.evidence] : [])),
    syllabusEvidence: conflict.syllabusActivity.evidence ?? []
  };
}
