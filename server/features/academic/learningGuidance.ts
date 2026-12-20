// Pass 14.3 — contextual academic guidance.
//
// A read-only, deterministic layer that turns verified academic evidence (recent
// and upcoming classes, syllabus topics and readings, assessments, study reports
// and explicit learning responses) into a few small, worthwhile actions for one
// day. It never writes records, never adds study demand and never creates
// calendar entries: the workload forecast and allocator do not read it.
import type {
  AcademicDocumentFact, AcademicOccurrence, Course, LearningGuidance, LearningKind, LearningRecommendation,
  LearningResponse, LocalDate, StudentContext, StudySession
} from '../../../shared/types';
import { academicDeadlines, academicOccurrences, calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import { instant } from '../../../shared/calendarTime';
import { resolveClock } from '../../../shared/clock';
import { subtract, sustainableDay } from '../../../shared/studyCapacity';
import { assessmentKind, defaultStudyWorkload } from '../../../shared/studyWorkload';
import { workloadModel } from './workloadEstimate';
import { forecastWorkload } from './workloadForecast';
import { daysBetween } from './studyDemand';
import type { ApplicationServices } from '../../../shared/services';
import type { Store } from '../../core/store';
import { ServiceError } from '../../core/errors';

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** At most this many separate suggestions are shown; attached focus lines do not count. */
export const MAX_GUIDANCE_ITEMS = 3;
const REVIEW_KINDS = new Set<AcademicOccurrence['kind']>(['lecture', 'class', 'seminar']);
const PREP_KINDS = new Set<AcademicOccurrence['kind']>(['lecture', 'class', 'seminar', 'tutorial', 'lab', 'workshop']);
const weekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const kindNouns: Partial<Record<AcademicOccurrence['kind'], string>> = { lecture: 'lecture', seminar: 'seminar', class: 'class', tutorial: 'tutorial', lab: 'lab', workshop: 'workshop' };

export interface GuidanceOptions {
  /** Instant used to decide which classes have ended. Defaults to the workspace clock on `today`. */
  nowMs?: number;
  /** Skip the capacity-flow forecast (used only by cheap callers; crunch then relies on near deadlines). */
  skipForecast?: boolean;
}

const mondayOf = (date: LocalDate) => calendarDay(date, 1 - calendarWeekday(date));
const shorten = (text: string, max = 80) => text.length <= max ? text : text.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';

function courseLabel(course: Course) {
  const shortName = course.name.trim().split(/[:–—-]/)[0].trim();
  return shortName && shortName.length <= 28 ? shortName : course.code;
}

function relativeDay(target: LocalDate, date: LocalDate) {
  if (target === date) return 'today';
  if (target === calendarDay(date, 1)) return 'tomorrow';
  if (target === calendarDay(date, -1)) return 'yesterday';
  const name = weekdayNames[calendarWeekday(target) - 1];
  const gap = daysBetween(date, target);
  if (gap > 0 && gap <= 6) return name;
  if (gap < 0 && gap >= -6) return 'on ' + name;
  return `${name.slice(0, 3)} ${monthNames[Number(target.slice(5, 7)) - 1]} ${Number(target.slice(8, 10))}`;
}
const possessiveDay = (target: LocalDate, date: LocalDate) => {
  const day = relativeDay(target, date);
  return day.startsWith('on ') ? day.slice(3) + "'s" : day + "'s";
};

/** Pure week mapping. Returns the syllabus week a class date belongs to, or undefined when evidence disagrees. */
export function courseWeek(classDates: LocalDate[], factWeeks: number[], date: LocalDate): number | undefined {
  const weeks = [...new Set(classDates.filter(d => d <= date).map(mondayOf))].sort();
  const current = mondayOf(date);
  if (!weeks.length || weeks.at(-1) !== current) return undefined;
  const byClasses = weeks.length;
  const byCalendar = Math.round(daysBetween(weeks[0], current) / 7) + 1;
  if (byClasses === byCalendar) return byClasses;
  const known = new Set(factWeeks);
  // Weeks without classes (breaks) between the first class and now, numbered by calendar.
  const classless: number[] = [];
  for (let n = 1, monday = weeks[0]; monday <= current; n++, monday = calendarDay(monday, 7)) if (!weeks.includes(monday)) classless.push(n);
  // A syllabus that skips exactly the break numbers counts calendar weeks.
  if (classless.every(n => !known.has(n)) && known.has(byCalendar)) return byCalendar;
  // A syllabus with contiguous numbering through this class week counts teaching weeks.
  let contiguous = true;
  for (let n = 1; n <= byClasses; n++) if (!known.has(n)) contiguous = false;
  if (contiguous && classless.some(n => known.has(n))) return byClasses;
  return undefined;
}

type Fact = AcademicDocumentFact & { documentId: string; week: number };

function weeklyFacts(state: StudentContext, courseId: string): Fact[] {
  return (state.documents ?? []).filter(doc => doc.courseId === courseId).flatMap(doc =>
    (doc.knowledge ?? []).filter((fact): fact is AcademicDocumentFact & { week: number } =>
      fact.include !== false && (fact.kind === 'topic' || fact.kind === 'reading') && typeof fact.week === 'number')
      .map(fact => ({ ...fact, documentId: doc.id })));
}
const factText = (fact: Fact) => fact.text.replace(/^Week\s+\d+\s*[—–:-]\s*/i, '').trim();

interface Candidate extends LearningRecommendation { attachTo?: { assessmentId?: string; until: LocalDate; requireAssessment?: boolean } }

export function learningGuidance(state: StudentContext, date: LocalDate = state.today, options: GuidanceOptions = {}): LearningGuidance {
  if (!state.courses.length || date < state.semester.start || date > state.semester.end) return { date, mode: 'outside', items: [] };
  const zone = state.profile.timezone;
  const nowMs = options.nowMs ?? (date === state.today ? resolveClock(zone, state.clock).nowMs
    : date < state.today ? instant(date, 1440, zone) : instant(date, 8 * 60, zone));
  const responses = state.learningResponses ?? [];
  const courses = new Map(state.courses.map(course => [course.id, course]));
  const deadlines = academicDeadlines(state);
  const model = workloadModel(state);
  const occurrences = academicOccurrences(state, state.semester.start, calendarDay(date, 2))
    .filter(item => item.confirmed && !item.optional && courses.has(item.courseId));
  const classDatesByCourse = new Map<string, LocalDate[]>();
  for (const item of occurrences) if (PREP_KINDS.has(item.kind)) {
    const list = classDatesByCourse.get(item.courseId) ?? [];
    list.push(item.date);
    classDatesByCourse.set(item.courseId, list);
  }
  const factCache = new Map<string, Fact[]>();
  const factsFor = (courseId: string) => {
    if (!factCache.has(courseId)) factCache.set(courseId, weeklyFacts(state, courseId));
    return factCache.get(courseId)!;
  };
  function grounded(courseId: string, classDate: LocalDate, kind: 'topic' | 'reading') {
    const facts = factsFor(courseId);
    if (!facts.length) return undefined;
    const week = courseWeek(classDatesByCourse.get(courseId) ?? [], facts.map(f => f.week), classDate);
    if (week === undefined) return undefined;
    const fact = facts.find(f => f.week === week && f.kind === kind);
    const text = fact && factText(fact);
    return fact && text && /\p{L}{3}/u.test(text) ? { week, text: shorten(text), documentId: fact.documentId } : undefined;
  }
  const upcomingAssessmentDays = (courseId: string) => deadlines
    .filter(item => item.courseId === courseId && item.gradePercent === null && item.dueDate >= date)
    .reduce((min, item) => Math.min(min, daysBetween(date, item.dueDate)), Infinity);
  const sessionsById = new Map(state.sessions.map(item => [item.id, item]));
  const logCourse = (log: StudentContext['logs'][number]) => log.courseId ?? sessionsById.get(log.sessionId)?.courseId;
  const logAssessment = (log: StudentContext['logs'][number]) => log.assessmentId ?? sessionsById.get(log.sessionId)?.assessmentId;

  function difficultySignal(course: Course) {
    return Math.max(0, course.difficulty - 3) * .6 + Math.max(0, 3 - course.confidence) * .8;
  }

  const candidates: Candidate[] = [];

  // 1. Review a class that just happened (retrieval while it is fresh).
  const latestByCourse = new Map<string, AcademicOccurrence>();
  for (const item of occurrences) {
    if (!REVIEW_KINDS.has(item.kind)) continue;
    const end = Date.parse(item.end);
    if (end > nowMs || end < nowMs - 30 * HOUR || item.date > date || item.date < calendarDay(date, -1)) continue;
    const prior = latestByCourse.get(item.courseId);
    if (!prior || prior.end < item.end) latestByCourse.set(item.courseId, item);
  }
  for (const [courseId, item] of latestByCourse) {
    const course = courses.get(courseId)!;
    const topic = grounded(courseId, item.date, 'topic');
    const noun = kindNouns[item.kind] ?? 'class';
    const when = possessiveDay(item.date, date);
    const minutes = course.difficulty >= 4 || course.confidence <= 2 ? 15 : 10;
    const soon = upcomingAssessmentDays(courseId);
    candidates.push({
      key: `lecture-review:${courseId}:${item.id}`, kind: 'lecture-review', category: 'opportunity', courseId, courseCode: course.code,
      title: `Review ${when} ${courseLabel(course)} ${noun}`,
      reason: topic ? `Your syllabus lists Week ${topic.week}: ${topic.text}` : 'Recall the main ideas from memory, then check your notes',
      focus: topic ? `Start by recalling ${when} ${noun} — Week ${topic.week}: ${topic.text}` : `Start by recalling the main ideas from ${when} ${noun}`,
      suggestedMinutes: minutes, expires: calendarDay(item.date, 1), topicWeek: topic?.week, topic: topic?.text,
      evidence: { occurrenceId: item.id, ...(topic ? { documentId: topic.documentId, week: topic.week } : {}) },
      score: 3 + difficultySignal(course) + (item.date === date ? 1 : 0) + (soon <= 14 ? 1.5 : 0),
      attachTo: { until: calendarDay(item.date, 1) }
    });
  }

  // 2. Prepare for the next class only when the syllabus names a reading for it.
  const nextByCourse = new Map<string, AcademicOccurrence>();
  for (const item of occurrences) {
    if (!PREP_KINDS.has(item.kind)) continue;
    const start = Date.parse(item.start);
    if (start <= nowMs || start > nowMs + 24 * HOUR) continue;
    const prior = nextByCourse.get(item.courseId);
    if (!prior || item.start < prior.start) nextByCourse.set(item.courseId, item);
  }
  for (const [courseId, item] of nextByCourse) {
    const reading = grounded(courseId, item.date, 'reading');
    if (!reading) continue;
    const course = courses.get(courseId)!;
    const when = possessiveDay(item.date, date);
    candidates.push({
      key: `class-prep:${courseId}:${item.id}`, kind: 'class-prep', category: 'opportunity', courseId, courseCode: course.code,
      title: `Skim the Week ${reading.week} reading before ${when} ${courseLabel(course)} ${kindNouns[item.kind] ?? 'class'}`,
      reason: `Your syllabus lists: ${reading.text}`,
      focus: `Skim the Week ${reading.week} reading first: ${reading.text}`,
      suggestedMinutes: 20, expires: item.date, topicWeek: reading.week, topic: reading.text,
      evidence: { occurrenceId: item.id, documentId: reading.documentId, week: reading.week },
      score: 2.5 + difficultySignal(course) * .5,
      attachTo: { until: item.date }
    });
  }

  // 3. Retrieval practice inside existing assessment preparation (attach only; adds no time).
  // 4. A brief check on an important assignment the plan is not already handling.
  const reportedAssessments = new Set(state.logs.map(logAssessment).filter(Boolean));
  for (const item of deadlines) {
    if (item.gradePercent !== null || item.dueDate < date) continue;
    const course = courses.get(item.courseId);
    if (!course) continue;
    const kind = assessmentKind(item);
    const est = model.estimate(item);
    const daysLeft = daysBetween(date, item.dueDate);
    if (kind !== 'assignment') {
      if (est.remaining <= 0 || est.opens > date) continue;
      const practice = est.purpose === 'problem-solving' ? 'Work a few practice problems from memory' : 'Quiz yourself from memory';
      candidates.push({
        key: `assessment-practice:${item.courseId}:${item.id}`, kind: 'assessment-practice', category: 'necessary', courseId: item.courseId,
        courseCode: course.code, assessmentId: item.id,
        title: `${practice} before ${possessiveDay(item.dueDate, date)} ${item.title}`,
        reason: 'Retrieval practice inside your planned preparation',
        focus: `${practice} first, then revisit what you missed — ${item.title} is ${relativeDay(item.dueDate, date)}`,
        suggestedMinutes: 0, expires: item.dueDate, evidence: { assessmentId: item.id },
        score: 5 + 4 / (1 + daysLeft),
        attachTo: { assessmentId: item.id, until: calendarDay(date, 1), requireAssessment: true }
      });
      continue;
    }
    if ((item.weightPercent ?? 0) < 10 || daysLeft < 3 || daysLeft > 10 || reportedAssessments.has(item.id) || item.remainingCorrection) continue;
    if (est.remaining <= 0) continue;
    const handled = state.sessions.some(s => s.assessmentId === item.id && s.status !== 'missed' && s.date >= date && s.date <= calendarDay(date, 3));
    if (handled) continue;
    candidates.push({
      key: `assignment-checkin:${item.courseId}:${item.id}`, kind: 'assignment-checkin', category: 'checkpoint', courseId: item.courseId,
      courseCode: course.code, assessmentId: item.id,
      title: `Check where you are on ${item.title}`,
      reason: `Due ${relativeDay(item.dueDate, date)} · ${item.weightPercent}% · nothing reported yet`,
      focus: `Check what is left on ${item.title}`,
      suggestedMinutes: 5, expires: calendarDay(item.dueDate, -3), evidence: { assessmentId: item.id },
      score: 2.5 + (item.weightPercent ?? 0) / 15 + 2 / (1 + daysLeft),
      attachTo: { assessmentId: item.id, until: calendarDay(item.dueDate, -3), requireAssessment: true }
    });
  }

  // 5. Revisit something the student explicitly reported as difficult (spaced, not the same day).
  const difficultyByCourse = new Map<string, { date: LocalDate; logId?: string; assessmentId?: string }>();
  const recent = state.logs.filter(log => log.date >= calendarDay(date, -14) && log.date <= date).sort((a, b) => a.date.localeCompare(b.date));
  for (const log of recent) {
    const courseId = logCourse(log);
    if (!courseId || !courses.has(courseId)) continue;
    const difficult = log.outcome === 'struggling' || (log.confidence !== undefined && log.confidence <= 2);
    const resolved = log.outcome === 'finished' || (log.confidence !== undefined && log.confidence >= 3);
    if (difficult) difficultyByCourse.set(courseId, { date: log.date, logId: log.id, assessmentId: logAssessment(log) });
    else if (resolved) difficultyByCourse.delete(courseId);
  }
  for (const checkIn of state.checkIns.filter(c => c.date >= calendarDay(date, -14) && c.date <= date)) {
    for (const [courseId, confidence] of Object.entries(checkIn.confidence)) {
      if (!courses.has(courseId)) continue;
      const prior = difficultyByCourse.get(courseId);
      if (confidence <= 2 && (!prior || prior.date < checkIn.date)) difficultyByCourse.set(courseId, { date: checkIn.date });
      else if (confidence >= 4 && prior && prior.date < checkIn.date) difficultyByCourse.delete(courseId);
    }
  }
  for (const [courseId, signal] of difficultyByCourse) {
    if (signal.date >= date) continue; // allow a night's spacing
    const course = courses.get(courseId)!;
    const assessment = signal.assessmentId ? deadlines.find(a => a.id === signal.assessmentId && a.gradePercent === null && a.dueDate >= date) : undefined;
    const nextClass = occurrences.filter(o => o.courseId === courseId && Date.parse(o.start) > nowMs && o.date <= calendarDay(date, 2))
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    const subject = assessment ? assessment.title : courseLabel(course);
    const anchor = signal.logId ?? 'check-in-' + signal.date;
    candidates.push({
      key: `revisit-difficult:${courseId}:${anchor}`, kind: 'revisit-difficult', category: 'opportunity', courseId, courseCode: course.code,
      ...(assessment ? { assessmentId: assessment.id } : {}),
      title: `Revisit ${subject}`,
      reason: `You marked it difficult ${relativeDay(signal.date, date)}` + (nextClass ? ` · before ${possessiveDay(nextClass.date, date)} class` : ''),
      focus: `Revisit what felt difficult ${relativeDay(signal.date, date)} before moving on`,
      suggestedMinutes: 15, expires: calendarDay(signal.date, 7),
      evidence: { ...(signal.logId ? { logId: signal.logId } : {}), ...(assessment ? { assessmentId: assessment.id } : {}) },
      score: 3.5 + difficultySignal(course) + (nextClass ? 1 : 0),
      attachTo: { ...(assessment ? { assessmentId: assessment.id } : {}), until: calendarDay(signal.date, 7) }
    });
  }

  // 6. Spaced recall only after a review the student actually marked done.
  const doneReviews = responses.filter(r => r.kind === 'lecture-review' && r.action === 'done' &&
    r.date >= calendarDay(date, -9) && r.date <= calendarDay(date, -5)).sort((a, b) => b.date.localeCompare(a.date));
  const spacedCourses = new Set<string>();
  for (const review of doneReviews) {
    const course = courses.get(review.courseId);
    if (!course || spacedCourses.has(course.id)) continue;
    const relevant = upcomingAssessmentDays(course.id) <= 21 || course.confidence <= 2 || difficultyByCourse.has(course.id);
    if (!relevant) continue;
    spacedCourses.add(course.id);
    const topic = review.topicWeek !== undefined ? factsFor(course.id).find(f => f.week === review.topicWeek && f.kind === 'topic') : undefined;
    const label = topic ? `Week ${review.topicWeek}: ${shorten(factText(topic))}` : `last week's ${courseLabel(course)} material`;
    candidates.push({
      key: `spaced-review:${course.id}:${review.key}`, kind: 'spaced-review', category: 'optional', courseId: course.id, courseCode: course.code,
      title: `Quick recall: ${label}`,
      reason: `You reviewed it ${relativeDay(review.date, date)} — a short recall now helps it stick`,
      focus: `Spend a few minutes recalling ${label}`,
      suggestedMinutes: 10, expires: calendarDay(review.date, 9), topicWeek: review.topicWeek, topic: topic ? shorten(factText(topic)) : undefined,
      evidence: { responseKey: review.key, ...(topic ? { documentId: topic.documentId, week: review.topicWeek } : {}) },
      score: 2 + difficultySignal(course),
      attachTo: { until: calendarDay(review.date, 9) }
    });
  }

  // Responses: done and dismissed are final, later hides for the rest of the day,
  // and repeated dismissals of one kind for a course suppress that kind for three weeks.
  const responded = new Map<string, LearningResponse>();
  for (const response of responses) responded.set(response.key, response);
  const suppressed = (courseId: string, kind: LearningKind) => responses.filter(r => r.courseId === courseId && r.kind === kind &&
    r.action === 'dismissed' && r.date >= calendarDay(date, -21) && r.date <= date).length >= 2;
  const visible = candidates.filter(item => {
    if (item.expires < date) return false;
    const response = responded.get(item.key);
    if (response && (response.action !== 'later' || response.date >= date)) return false;
    return !suppressed(item.courseId, item.kind);
  });

  // Attach to existing planned study instead of adding another task.
  const live = (session: StudySession) => session.status === 'planned' && (session.mode !== 'timed' || Date.parse(session.end) > nowMs);
  const planned = state.sessions.filter(s => s.date >= date && s.date <= calendarDay(date, 2) && live(s))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.mode === 'timed' ? a.start : '').localeCompare(b.mode === 'timed' ? b.start : ''));
  const taken = new Set<string>();
  visible.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  for (const item of visible) {
    const target = item.attachTo!;
    const match = planned.find(s => !taken.has(s.id) && s.date <= target.until && s.courseId === item.courseId &&
      (target.requireAssessment ? s.assessmentId === target.assessmentId : !target.assessmentId || !s.assessmentId || s.assessmentId === target.assessmentId))
      ?? (target.requireAssessment ? undefined : planned.find(s => !taken.has(s.id) && s.date === date && s.blockKind === 'general' && !s.courseId));
    if (match) { item.attachedSessionId = match.id; taken.add(match.id); }
  }

  const attached = visible.filter(item => item.attachedSessionId);
  const coursesWithFocus = new Set(attached.map(item => item.courseId));
  // Necessary practice only ever appears inside existing preparation.
  const standalone = visible.filter(item => !item.attachedSessionId && item.category !== 'necessary' && !coursesWithFocus.has(item.courseId));

  // Pressure and capacity decide how much optional guidance is worth showing.
  const rule = state.profile.studyWorkload ?? defaultStudyWorkload;
  const weekday = calendarWeekday(date);
  let mode: LearningGuidance['mode'] = 'normal';
  if (rule.restDays.includes(weekday)) mode = 'rest';
  else {
    const day = sustainableDay(state, date, rule);
    const plannedMinutes = state.sessions.filter(s => s.date === date && s.status === 'planned').reduce((n, s) => n + s.durationMinutes, 0);
    const reported = state.logs.filter(l => l.date === date).reduce((n, l) => n + l.actualMinutes, 0);
    let open = day.available.slots.map(slot => ({ start: Math.max(slot.start, nowMs), end: Math.min(slot.end, day.cutoff) }))
      .filter(slot => slot.end > slot.start);
    for (const s of state.sessions) if (s.date === date && s.mode === 'timed' && s.status !== 'missed') open = subtract(open, Date.parse(s.start), Date.parse(s.end));
    const openMinutes = open.reduce((n, slot) => n + (slot.end - slot.start) / MINUTE, 0);
    if (plannedMinutes + reported >= day.limit || openMinutes < 10) mode = 'full';
    else {
      // Pressure means work due within two days that the plan does not already cover.
      const near = deadlines.some(item => {
        if (item.gradePercent !== null || item.dueDate < date || daysBetween(date, item.dueDate) > 2) return false;
        const covered = state.sessions.filter(s => s.assessmentId === item.id && s.status === 'planned' && s.date >= date && s.date <= item.dueDate)
          .reduce((n, s) => n + s.durationMinutes, 0);
        return model.estimate(item).remaining - covered >= 60;
      });
      const horizon = calendarDay(date, 7);
      const short = !near && !options.skipForecast && forecastWorkload(state).items.some(item => item.missing > 0 && (item.startBy ?? item.opens) <= horizon);
      if (near || short) mode = 'crunch';
    }
  }

  const chosen: Candidate[] = [];
  if (mode === 'normal' || mode === 'crunch') {
    const limit = mode === 'crunch' ? 1 : MAX_GUIDANCE_ITEMS;
    const seen = new Set<string>();
    for (const item of standalone) {
      if (chosen.length >= limit) break;
      if (seen.has(item.courseId)) continue;
      if (mode === 'crunch' && (item.suggestedMinutes > 10 || item.category === 'optional')) continue;
      seen.add(item.courseId);
      chosen.push(item);
    }
  }
  const items = [...attached, ...chosen].map(({ attachTo: _attach, ...item }) => ({ ...item, score: Math.round(item.score * 10) / 10 }));
  return { date, mode, items };
}

/** Keep a bounded learning response history: at most 120 days and 400 entries, latest per key. */
export function pruneLearningResponses(responses: LearningResponse[], today: LocalDate): LearningResponse[] {
  const cutoff = calendarDay(today, -120);
  const latest = new Map<string, LearningResponse>();
  for (const response of responses) if (response.date >= cutoff) latest.set(response.key, response);
  return [...latest.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-400);
}

export function learningServices(store: Store): Pick<ApplicationServices, 'getLearningGuidance' | 'respondToLearning'> {
  return {
    async getLearningGuidance({ date }) {
      const state = store.read();
      return learningGuidance(state, date ?? state.today);
    },
    // A focused write: it never previews or applies schedule changes and never touches sessions, logs or estimates.
    respondToLearning: ({ key, action }) => store.mutate(state => {
      if (action === 'restore') {
        // Undo only today's response; earlier history stays as recorded.
        const prior = (state.learningResponses ?? []).find(r => r.key === key && r.date === state.today);
        if (!prior) throw new ServiceError('NOT_FOUND', 'There is no response to undo for this suggestion today.');
        state.learningResponses = (state.learningResponses ?? []).filter(r => r !== prior);
        return prior;
      }
      const item = learningGuidance(state, state.today, { skipForecast: true }).items.find(entry => entry.key === key)
        ?? learningGuidance(state, state.today).items.find(entry => entry.key === key);
      if (!item) throw new ServiceError('CONFLICT', 'This suggestion is no longer current.');
      if (item.category === 'necessary' && action === 'done') throw new ServiceError('INVALID_INPUT', 'Report this preparation through its study block.');
      const response: LearningResponse = {
        key, courseId: item.courseId, kind: item.kind, action, date: state.today,
        ...(item.topicWeek !== undefined ? { topicWeek: item.topicWeek } : {})
      };
      state.learningResponses = pruneLearningResponses([...(state.learningResponses ?? []), response], state.today);
      return response;
    })
  };
}
