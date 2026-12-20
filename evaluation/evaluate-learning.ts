// Pass 14.3 learning-guidance evaluator.
//
// Walks every teaching day of the realistic Fall 2026 semester (with the shared
// allocator's plan in place) and a midterm-crunch variant, under three simulated
// student behaviours, and reports whether guidance stays small, grounded,
// non-duplicative and pressure-aware. Syllabus topic facts are annotated
// evaluation data with a known week-numbering scheme per course, so topic
// accuracy is measured against ground truth rather than the engine's own logic.
import { performance } from 'node:perf_hooks';
import { allocate } from '../server/features/academic/engine';
import { learningGuidance, MAX_GUIDANCE_ITEMS, pruneLearningResponses } from '../server/features/academic/learningGuidance';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { academicOccurrences, calendarDay, calendarWeekday, isClassKind } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import type { LearningRecommendation, LearningResponse, StudentContext } from '../shared/types';
import { fall2026Semester, ts } from './fall2026-fixture';

const zone = 'America/Toronto';
const mondayOf = (date: string) => calendarDay(date, 1 - calendarWeekday(date));

type Numbering = 'teaching' | 'calendar';
// Annotated syllabus evidence: calculus numbers teaching weeks, history numbers calendar
// weeks (skipping reading week), biology lists only a few weeks, CS and philosophy have none.
const syllabi: { courseId: string; numbering: Numbering; weeks: number[]; readings?: boolean }[] = [
  { courseId: 'calculus', numbering: 'teaching', weeks: Array.from({ length: 13 }, (_, i) => i + 1) },
  { courseId: 'history', numbering: 'calendar', weeks: Array.from({ length: 14 }, (_, i) => i + 1).filter(w => w !== 7), readings: true },
  { courseId: 'biology', numbering: 'teaching', weeks: [1, 2, 5] }
];

function withSyllabi(s: StudentContext) {
  for (const syllabus of syllabi) s.documents.push({
    id: 'doc-' + syllabus.courseId, courseId: syllabus.courseId, title: 'Syllabus', filename: 'syllabus.pdf', size: 1, uploadedAt: '2026-08-20T12:00:00Z',
    knowledge: syllabus.weeks.flatMap(week => [
      { kind: 'topic' as const, week, text: `Week ${week} — ${syllabus.courseId} topic ${week}`, evidence: [] },
      ...(syllabus.readings ? [{ kind: 'reading' as const, week, text: `Week ${week} — Reader chapter ${week}`, evidence: [] }] : [])
    ])
  });
  return s;
}

/** Independent ground truth for the annotated numbering schemes. */
function expectedWeek(s: StudentContext, courseId: string, date: string): number | undefined {
  const syllabus = syllabi.find(item => item.courseId === courseId);
  if (!syllabus) return undefined;
  const classWeeks = [...new Set(academicOccurrences(s, s.semester.start, date)
    .filter(o => o.courseId === courseId && o.confirmed && !o.optional && isClassKind(o.kind)).map(o => mondayOf(o.date)))].sort();
  if (!classWeeks.length) return undefined;
  return syllabus.numbering === 'teaching' ? classWeeks.length : Math.round((Date.parse(mondayOf(date)) - Date.parse(classWeeks[0])) / 604_800_000) + 1;
}

function planned(s: StudentContext) {
  s.sessions = allocate(structuredClone(s), s.semester.start, s.semester.end).sessions;
  return s;
}

type Behaviour = 'ignores' | 'does' | 'dismisses';

function walk(name: string, base: StudentContext, from: string, through: string, behaviour: Behaviour) {
  const s = structuredClone(base);
  s.learningResponses = [];
  const perDay: number[] = [];
  let attached = 0, grounded = 0, topicChecked = 0, topicCorrect = 0, duplicates = 0, expired = 0, crunchDays = 0, crunchMax = 0, fullDays = 0;
  let calls = 0;
  const kinds: Record<string, number> = {};
  const times: number[] = [];
  for (let date = from; date <= through; date = calendarDay(date, 1)) {
    if (calendarWeekday(date) > 5) continue;
    s.today = date;
    for (const hour of [8, 17]) {
      const nowMs = instant(date, hour * 60, zone);
      const t0 = performance.now();
      const guidance = learningGuidance(s, date, { nowMs });
      times.push(performance.now() - t0);
      calls++;
      const free = guidance.items.filter(item => !item.attachedSessionId);
      attached += guidance.items.length - free.length;
      if (hour === 17) perDay.push(free.length);
      if (guidance.mode === 'crunch') { crunchDays++; crunchMax = Math.max(crunchMax, free.length); }
      if (guidance.mode === 'full') fullDays++;
      for (const item of guidance.items) {
        kinds[item.kind] = (kinds[item.kind] ?? 0) + 1;
        if (item.expires < date) expired++;
        if (item.topicWeek !== undefined && item.kind !== 'spaced-review') {
          grounded++;
          const classDate = item.evidence.occurrenceId?.split('@')[1] ?? date;
          const truth = expectedWeek(s, item.courseId, classDate);
          topicChecked++;
          if (truth === item.topicWeek) topicCorrect++;
        }
      }
      // A standalone item for a course that still has live planned study today would duplicate it.
      for (const item of free) if (s.sessions.some(session => session.date === date && session.courseId === item.courseId &&
        session.status === 'planned' && (session.mode !== 'timed' || Date.parse(session.end) > nowMs))) duplicates++;
      if (hour === 17 && behaviour !== 'ignores') respond(s, free, behaviour === 'does' ? 'done' : 'dismissed', date);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const days = perDay.length;
  return {
    scenario: name, behaviour, teachingDays: days,
    meanPerDay: Math.round(perDay.reduce((n, v) => n + v, 0) / Math.max(1, days) * 100) / 100,
    maxPerDay: Math.max(0, ...perDay), quietDays: perDay.filter(v => v === 0).length,
    distribution: [0, 1, 2, 3].map(n => perDay.filter(v => v === n).length),
    attachedFocus: attached, groundedTopics: grounded, topicAccuracy: topicChecked ? `${topicCorrect}/${topicChecked}` : 'n/a',
    crunchSamples: crunchDays, crunchMaxStandalone: crunchMax, fullSamples: fullDays,
    duplicates, expiredSurfaced: expired, kinds,
    medianMs: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, calls
  };
}

function respond(s: StudentContext, items: LearningRecommendation[], action: 'done' | 'dismissed', date: string) {
  const added: LearningResponse[] = items.filter(item => item.category !== 'necessary').map(item => ({
    key: item.key, courseId: item.courseId, kind: item.kind, action, date, ...(item.topicWeek !== undefined ? { topicWeek: item.topicWeek } : {})
  }));
  s.learningResponses = pruneLearningResponses([...(s.learningResponses ?? []), ...added], date);
}

function invariance(base: StudentContext) {
  const s = structuredClone(base);
  let identical = 0, checked = 0;
  for (const date of ['2026-09-21', '2026-10-19', '2026-11-16', '2026-12-01']) {
    s.today = date;
    s.learningResponses = [];
    const before = JSON.stringify(forecastWorkload(s)) + JSON.stringify(allocate(structuredClone(s), date, calendarDay(date, 13)).sessions);
    const shown = learningGuidance(s, date, { nowMs: instant(date, 17 * 60, zone) }).items;
    s.learningResponses = shown.map(item => ({ key: item.key, courseId: item.courseId, kind: item.kind, action: 'done' as const, date }));
    const after = JSON.stringify(forecastWorkload(s)) + JSON.stringify(allocate(structuredClone(s), date, calendarDay(date, 13)).sessions);
    checked++;
    if (before === after) identical++;
  }
  return { check: 'workload and allocation unchanged by learning responses', identical: `${identical}/${checked}` };
}

const semester = planned(withSyllabi(fall2026Semester()));
const crunch = (() => {
  const s = withSyllabi(fall2026Semester());
  for (const day of ['2026-10-13', '2026-10-15', '2026-10-19', '2026-10-21']) {
    s.commitments.push({ id: 'shift-' + day, title: 'Retail shift', category: 'work', start: ts(day, '11:00'), end: ts(day, '16:00') });
  }
  // Repeated difficulty in calculus before its midterm.
  s.sessions.push({ id: 'calc-hard', courseId: 'calculus', title: 'Calculus practice', date: '2026-10-08', status: 'completed', mode: 'flexible', durationMinutes: 50 });
  s.logs.push({ id: 'calc-hard-log', sessionId: 'calc-hard', date: '2026-10-08', status: 'completed', outcome: 'struggling', actualMinutes: 50, confidence: 2 });
  return planned(s);
})();
const limited = planned(fall2026Semester()); // no syllabus topics at all

const results = [
  ...(['ignores', 'does', 'dismisses'] as Behaviour[]).map(b => walk('full 5-course semester', semester, '2026-09-02', '2026-12-04', b)),
  walk('midterm crunch with shifts and reported difficulty', crunch, '2026-10-05', '2026-10-30', 'ignores'),
  walk('limited syllabus information', limited, '2026-09-02', '2026-12-04', 'ignores')
];
for (const row of results) console.log(JSON.stringify(row));
const inv = invariance(semester);
console.log(JSON.stringify(inv));

const failures = results.flatMap(row => [
  row.maxPerDay > MAX_GUIDANCE_ITEMS && `${row.scenario}/${row.behaviour}: ${row.maxPerDay} items in a day`,
  row.crunchMaxStandalone > 1 && `${row.scenario}/${row.behaviour}: ${row.crunchMaxStandalone} items during crunch`,
  row.duplicates > 0 && `${row.scenario}/${row.behaviour}: ${row.duplicates} duplicates of planned study`,
  row.expiredSurfaced > 0 && `${row.scenario}/${row.behaviour}: ${row.expiredSurfaced} expired items surfaced`,
  row.topicAccuracy !== 'n/a' && row.topicAccuracy.split('/')[0] !== row.topicAccuracy.split('/')[1] && `${row.scenario}/${row.behaviour}: topic accuracy ${row.topicAccuracy}`
]).filter(Boolean);
if (results.at(-1)!.groundedTopics !== 0) failures.push('limited syllabus named a topic');
if (inv.identical !== '4/4') failures.push('learning responses changed workload or allocation');
if (failures.length) { console.error('FAIL\n' + failures.join('\n')); process.exitCode = 1; }
else console.log('PASS: guidance stays within limits, grounded, non-duplicative and workload-neutral.');
