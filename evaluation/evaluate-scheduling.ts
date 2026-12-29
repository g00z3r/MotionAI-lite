import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import { createLegacyDemo } from '../tests/legacy-demo';
import type { AcademicActivity, Assessment, Course, StudentContext, StudySession } from '../shared/types';
import { academicOccurrences, calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { studyCapacity } from '../shared/studyCapacity';
import { instant, localParts } from '../shared/calendarTime';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultStudyPlanning, defaultStudyWorkload, importantShortfalls } from '../shared/studyWorkload';

const end = '2026-10-25';
const timezone = 'America/Toronto';
const ts = (day: string, clock: string) => {
  const [h, m] = clock.split(':').map(Number);
  return new Date(instant(day, h * 60 + m, timezone)).toISOString();
};
const plan: typeof allocate = process.argv[2] ? (await import(pathToFileURL(resolve(process.argv[2])).href)).allocate : allocate;

function fixture() {
  const state = createLegacyDemo();
  state.sessions = [];
  state.logs = [];
  state.profile.semesterEnd = end;
  state.availability = state.availability.map(w => ({ ...w, startTime: '08:00', endTime: '23:00' }));
  return state;
}

import { fall2026Semester } from './fall2026-fixture';

function metrics(state: StudentContext, sessions: StudySession[], rangeStart = state.today, rangeEnd = end) {
  const planned = sessions.filter(s => s.status === 'planned' && s.date >= rangeStart && s.date <= rangeEnd);
  const byAssessment = new Map(state.assessments.map(a => [a.id, a]));
  const dates = [...new Set(planned.map(s => s.date))].sort();
  const clock = (time: string) => localParts(Date.parse(time), state.profile.timezone).minutes;
  const starts = new Map<number, number>();
  const rule = state.profile.studyWorkload ?? defaultStudyWorkload;

  let totalDays = 0, eligibleDays = 0, freeDays = 0;
  let peakStudy = 0, peakAcademic = 0, breaks = 0, switches = 0, maxSwitchesPerDay = 0;
  let consecutive = 0, gaps = 0, sameDayTaskSplits = 0, shortGapReturns = 0;
  const dailyTotals: number[] = [];
  const firstStarts = new Map<number, number>();
  let sameWeekdayStartDifference = 0, comparableStarts = 0;

  for (let date = rangeStart; date <= rangeEnd; date = calendarDay(date, 1)) {
    totalDays++;
    const weekday = calendarWeekday(date);
    const cap = studyCapacity(state, date);
    const isRest = rule.restDays.includes(weekday);
    if (!isRest && cap.slots.some(sl => sl.end - sl.start >= 15 * 60_000)) eligibleDays++;

    const day = planned.filter(s => s.date === date);
    const studyMin = day.reduce((n, s) => n + s.durationMinutes, 0);
    if (studyMin === 0) freeDays++;
    else dailyTotals.push(studyMin);

    const classMin = cap.classes.reduce((n, c) => n + Math.round((c.end - c.start) / 60_000), 0);
    peakStudy = Math.max(peakStudy, studyMin);
    peakAcademic = Math.max(peakAcademic, studyMin + classMin);

    const taskCounts = new Map<string, number>();
    for (const s of day) {
      if (s.assessmentId) taskCounts.set(s.assessmentId, (taskCounts.get(s.assessmentId) ?? 0) + 1);
    }
    for (const count of taskCounts.values()) if (count > 1) sameDayTaskSplits += count - 1;

    const timed = day.filter(s => s.mode === 'timed').sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    if (timed.length) {
      const at = clock(timed[0].start);
      const previous = firstStarts.get(weekday);
      if (previous !== undefined) {
        sameWeekdayStartDifference += Math.abs(at - previous);
        comparableStarts++;
      }
      firstStarts.set(weekday, at);
    }
    const derived = cap.derived;
    let streak = 0, daySwitches = 0;
    const runCourses = new Set<string>();
    timed.forEach((s, i) => {
      starts.set(clock(s.start), 1 + (starts.get(clock(s.start)) || 0));
      const prior = timed[i - 1];
      const gap = prior ? (Date.parse(s.start) - Date.parse(prior.end)) / 60000 : Infinity;
      if (prior && prior.courseId !== s.courseId) { switches++; daySwitches++; }
      if (gap > 45 || (prior && cap.classes.some(row => row.start < Date.parse(s.start) && row.end > Date.parse(prior.end)))) runCourses.clear();
      if (prior?.courseId !== s.courseId && runCourses.has(s.courseId)) shortGapReturns++;
      runCourses.add(s.courseId);
      const required = prior ? prior.durationMinutes <= 25 ? 5 : prior.durationMinutes <= 60 ? 10 : 20 : 0;
      if (gap < required) breaks++;
      streak = gap < 5 ? streak + s.durationMinutes + gap : s.durationMinutes;
      consecutive = Math.max(consecutive, streak);
      if (derived.some(w => w.start <= Date.parse(s.start) && w.end >= Date.parse(s.end))) gaps++;
    });
    maxSwitchesPerDay = Math.max(maxSwitchesPerDay, daySwitches);
  }

  const durations = planned.map(s => s.durationMinutes).sort((a, b) => a - b);
  const fragmented = planned.filter(s => {
    if (s.durationMinutes >= 30) return false;
    if (!s.assessmentId) return false;
    const est = byAssessment.get(s.assessmentId)?.estimatedStudyMinutes;
    return est === undefined || est >= 45;
  }).length;
  const under30 = planned.filter(s => s.durationMinutes < 30).length;
  const meanDuration = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
  const medianDuration = durations.length ? durations[Math.floor(durations.length / 2)] : 0;
  const avgDailyStudy = dailyTotals.length ? dailyTotals.reduce((a, b) => a + b, 0) / dailyTotals.length : 0;
  const dayLoadSpread = dailyTotals.length > 1
    ? Math.round(Math.sqrt(dailyTotals.reduce((acc, v) => acc + (v - avgDailyStudy) ** 2, 0) / dailyTotals.length))
    : 0;

  return {
    sessions: planned.length,
    minutes: planned.reduce((n, s) => n + s.durationMinutes, 0),
    peak: peakStudy,
    peakAcademic,
    days: dates.length,
    eligibleDays,
    freeDays,
    dayLoadSpread,
    consecutive,
    breaks,
    switches,
    shortGapReturns,
    sameWeekdayStartDifference: comparableStarts ? Math.round(sameWeekdayStartDifference / comparableStarts) : null,
    maxSwitchesPerDay,
    fragmented,
    under30,
    sameDayTaskSplits,
    meanDuration,
    medianDuration,
    shortest: durations.length ? durations[0] : 0,
    gaps,
    encounters: state.courses.map(c => new Set(planned.filter(s => s.courseId === c.id).map(s => s.date)).size),
    repeatStart: Math.max(0, ...starts.values()),
    weekend: planned.filter(s => calendarWeekday(s.date) >= 6).length,
    late: planned.filter(s => s.mode === 'timed' && clock(s.end) > 21 * 60).length,
    deadline: planned.filter(s => state.assessments.some(a => a.id === s.assessmentId && (a.dueDate < s.date || (a.start && s.mode === 'timed' && Date.parse(s.end) > Date.parse(a.start))))).length,
    recovery: planned.filter(s => s.title === 'Catch-up study').reduce((n, s) => n + s.durationMinutes, 0)
  };
}

// Legacy 1-week scenarios (preserved for backward baseline comparison)
const scenarios: Record<string, (state: StudentContext) => void> = {
  'wide windows, no imminent deadlines': s => { s.assessments = []; s.goals.forEach(g => g.weeklyMinutes = 95); },
  'difficult courses and concurrent deadlines': s => {
    s.courses.forEach(c => { c.difficulty = 5; c.confidence = 1; });
    s.profile.preferredSessionMinutes = 90;
  },
  'writing and retrieval need different session lengths': s => {
    s.profile.preferredSessionMinutes = 90;
    s.assessments = [{ id: 'essay', courseId: s.courses[0].id, title: 'Research essay', dueDate: '2026-10-23', weightPercent: 30, gradePercent: null, estimatedStudyMinutes: 180 },
      { id: 'quiz', courseId: s.courses[1].id, title: 'Quiz', dueDate: '2026-10-22', weightPercent: 5, gradePercent: null, estimatedStudyMinutes: 20 }];
  },
  'several problem sets share the same evening window': s => {
    s.courses = s.courses.slice(0, 3);
    s.commitments = [];
    s.profile.studyPlanning = { ...defaultStudyPlanning, requireBreaks: true, availabilityConfirmed: true };
    s.profile.studyWorkload = { ...defaultStudyWorkload, dailyMinutes: 180 };
    s.profile.preferredSessionMinutes = 45;
    s.availability = s.availability.map(window => ({ ...window, startTime: '16:00', endTime: '21:00' }));
    const work = [
      ['cs', 1, 45], ['cs', 1, 60], ['cs', 2, 30], ['calculus', 2, 40],
      ['calculus', 2, 45], ['psych', 2, 40], ['calculus', 0, 60], ['cs', 1, 30]
    ] as const;
    s.assessments = work.map(([courseId, days, estimatedStudyMinutes], index) => ({
      id: 'item-' + index, courseId, title: 'Problem set ' + (index + 1), dueDate: calendarDay(s.today, days),
      weightPercent: 8, gradePercent: null, estimatedStudyMinutes
    }));
  },
  'work shifts, campus gaps and weekend recovery': s => {
    s.availability = s.availability.filter(w => w.weekday < 7).map(w => ({ ...w, startTime: '16:00', endTime: '23:00' }));
    const [math, cs] = s.courses;
    s.academicActivities = [[math.id, '09:00', '10:30'], [cs.id, '13:00', '14:00']].map(([courseId, startTime, endTime], i) => ({
      id: 'class-' + i, courseId, kind: 'lecture', title: 'Lecture', confirmed: true, optional: false,
      schedule: { startDate: s.today, endDate: end, startTime, endTime, weekdays: [1, 3, 5] }
    }));
    for (const date of ['19', '21', '23', '24', '25']) s.commitments.push({ id: 'shift-' + date, title: 'Shift', category: 'work', start: `2026-10-${date}T16:00:00-04:00`, end: `2026-10-${date}T23:00:00-04:00` });
  },
  'repeated missed optional review': s => {
    s.assessments = [];
    s.goals.forEach(g => g.weeklyMinutes = 95);
    for (const [i, date] of ['2026-10-12', '2026-10-14', '2026-10-16'].entries()) {
      s.sessions.push({ id: 'miss-' + i, courseId: s.courses[0].id, date, durationMinutes: 60, status: 'missed', mode: 'flexible', title: 'Review' });
      s.logs.push({ id: 'log-' + i, sessionId: 'miss-' + i, date, actualMinutes: 0, status: 'missed' });
    }
  },
  'severely insufficient capacity': s => { s.availability = [{ id: 'one', weekday: 2, startTime: '11:00', endTime: '11:50' }]; }
};

for (const [name, setup] of Object.entries(scenarios)) {
  const state = fixture();
  setup(state);
  const result = plan(state, state.today, end);
  const times = [];
  for (let i = 0; i < 25; i++) {
    const start = performance.now();
    plan(state, state.today, end);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const next = plan({ ...state, sessions: result.sessions }, state.today, end);
  const before = new Set(result.sessions.map(s => s.id));
  const after = new Map(next.sessions.map(s => [s.id, JSON.stringify(s)]));
  const churn = result.sessions.filter(s => after.get(s.id) !== JSON.stringify(s)).length + next.sessions.filter(s => !before.has(s.id)).length;
  console.log(JSON.stringify({
    name, ...metrics(state, result.sessions, state.today, end), unscheduled: result.unscheduledMinutes,
    warnings: importantShortfalls(state, result.studyShortfalls, state.today).length, churn, medianMs: +times[12].toFixed(2),
    classOccurrences: academicOccurrences(state, state.today, end).length
  }));
}

// Human-centered Pass 14.2 scenarios (default provisional timed planning)
const humanScenarios: { name: string; build: () => { state: StudentContext; start: string; end: string } }[] = [
  {
    name: 'quiet week (5-course start)',
    build: () => {
      const state = fall2026Semester();
      return { state, start: '2026-09-01', end: '2026-09-07' };
    }
  },
  {
    name: 'clustered Friday deadlines (4 courses, wide availability)',
    build: () => {
      const state = fall2026Semester();
      state.today = '2026-10-19';
      state.profile.preferredSessionMinutes = 75;
      state.availability = [1, 2, 3, 4, 5].map(w => ({ id: 'w' + w, weekday: w, startTime: '09:00', endTime: '20:00' }));
      state.assessments = [
        { id: 'c1', courseId: 'calculus', title: 'Problem Set 4', dueDate: '2026-10-23', weightPercent: 10, gradePercent: null, estimatedStudyMinutes: 120 },
        { id: 'c2', courseId: 'computing', title: 'Lab Assignment 3', dueDate: '2026-10-23', weightPercent: 15, gradePercent: null, estimatedStudyMinutes: 150 },
        { id: 'c3', courseId: 'history', title: 'Primary Source Essay', dueDate: '2026-10-23', weightPercent: 20, gradePercent: null, estimatedStudyMinutes: 180 },
        { id: 'c4', courseId: 'biology', title: 'Ecology Quiz', dueDate: '2026-10-22', weightPercent: 5, gradePercent: null, estimatedStudyMinutes: 45 }
      ];
      return { state, start: '2026-10-19', end: '2026-10-25' };
    }
  },
  {
    name: 'midterm exam period (irregular shifts + roster horizon)',
    build: () => {
      const state = fall2026Semester();
      state.today = '2026-10-12';
      state.profile.workSchedule = { knownThrough: '2026-10-25' };
      for (const day of ['2026-10-13', '2026-10-15', '2026-10-19', '2026-10-21']) {
        state.commitments.push({ id: 'shift-' + day, title: 'Retail shift', category: 'work', start: ts(day, '11:00'), end: ts(day, '16:00') });
      }
      return { state, start: '2026-10-12', end: '2026-11-01' };
    }
  },
  {
    name: 'fragmented availability (short pockets across 5 days)',
    build: () => {
      const state = fall2026Semester();
      state.today = '2026-09-21';
      state.academicActivities = [];
      state.availability = [1, 2, 3, 4, 5].flatMap(w => [
        { id: `am-${w}`, weekday: w, startTime: '08:30', endTime: '09:30' },
        { id: `mid-${w}`, weekday: w, startTime: '12:15', endTime: '13:15' },
        { id: `pm-${w}`, weekday: w, startTime: '17:00', endTime: '18:30' }
      ]);
      return { state, start: '2026-09-21', end: '2026-10-04' };
    }
  },
  {
    name: 'realistic 5-course semester (full Fall 2026)',
    build: () => {
      const state = fall2026Semester();
      return { state, start: state.semester.start, end: state.semester.end };
    }
  }
];

for (const sc of humanScenarios) {
  const { state, start: rStart, end: rEnd } = sc.build();
  const result = plan(state, rStart, rEnd);
  validateSchedule(state, result.sessions, new Set(result.sessions.filter(s => s.date >= rStart).map(s => s.date)));
  const next = plan({ ...state, sessions: result.sessions }, rStart, rEnd);
  const before = new Set(result.sessions.map(s => s.id));
  const after = new Map(next.sessions.map(s => [s.id, JSON.stringify(s)]));
  const churn = result.sessions.filter(s => after.get(s.id) !== JSON.stringify(s)).length + next.sessions.filter(s => !before.has(s.id)).length;
  console.log(JSON.stringify({
    suite: 'human',
    name: sc.name,
    ...metrics(state, result.sessions, rStart, rEnd),
    unscheduled: result.unscheduledMinutes,
    churn
  }));
}

const term = fixture();
term.profile.semesterEnd = term.semester.end;
Object.entries(scenarios).find(([name]) => name.startsWith('work shifts'))![1](term);
for (const row of term.academicActivities || []) if (row.schedule) row.schedule.endDate = term.semester.end;
const full = plan(term, term.today, term.semester.end);
const termTimes = Array.from({ length: 15 }, () => {
  const start = performance.now();
  plan(term, term.today, term.semester.end);
  return performance.now() - start;
}).sort((a, b) => a - b);
console.log(JSON.stringify({ name: 'full remaining term', sessions: full.sessions.length, medianMs: +termTimes[7].toFixed(2) }));

if (!process.argv[2]) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-scheduling-eval-'));
  try {
    const store = await openStore(join(dir, 'eval.json')), api = createServices(store);
    const state = fixture();
    state.profile.semesterEnd = state.semester.end = end;
    state.commitments = [];
    state.academicActivities = [];
    state.academicExceptions = [];
    state.assessments = [{ id: 'essay', courseId: state.courses[0].id, title: 'Essay', dueDate: '2026-10-23', weightPercent: 30, gradePercent: null, estimatedStudyMinutes: 180 }];
    state.sessions = allocate(state, state.today, end).sessions;
    await store.mutate(draft => Object.assign(draft, state, { revision: draft.revision }));
    const free = await api.previewCommitmentChange({ kind: 'add', title: 'Research seminar', start: '2026-10-19T07:00:00-04:00', end: '2026-10-19T08:00:00-04:00', applyIfUnchanged: true });
    const event = store.read().commitments[0];
    const move = await api.previewCommitmentChange({ kind: 'edit', id: event.id, title: event.title, start: '2026-10-19T07:15:00-04:00', end: '2026-10-19T08:15:00-04:00', applyIfUnchanged: true });
    const displaced = state.sessions.find(s => s.mode === 'timed' && s.assessmentId === 'essay' && s.date > state.today)!;
    if (displaced.mode !== 'timed') throw new Error('Fixture needs a dated timed session.');
    const shift = await api.previewCommitmentChange({ kind: 'add', title: 'New work shift', category: 'work', start: displaced.start, end: displaced.end, applyIfUnchanged: true });
    await api.applyScheduleChanges({ proposalId: shift.id, approved: true });
    const reportable = store.read().sessions.find(s => s.assessmentId === 'essay' && s.date === state.today)!;
    const { proposal: finished } = await api.submitCheckIn({ date: state.today, note: 'Finished the essay', confidence: {}, reports: [{ sessionId: reportable.id, actualMinutes: 20, status: 'completed', outcome: 'finished' }] });
    await api.applyScheduleChanges({ proposalId: finished.id, approved: true });
    console.log(JSON.stringify({
      name: 'calendar maintenance, late shifts and reclaimed time', freeEvent: free.changes.length,
      smallMove: move.changes.length, shiftChanges: shift.changes.length, minutesFreed: finished.changes.reduce((n, row) => n + (row.before?.durationMinutes ?? 0) - (row.after?.durationMinutes ?? 0), 0),
      replacementSessions: finished.changes.filter(row => !row.before).length
    }));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
