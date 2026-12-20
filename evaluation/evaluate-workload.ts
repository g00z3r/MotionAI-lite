import { performance } from 'node:perf_hooks';
import { createSeed } from '../server/core/seed';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import { defaultStudyPlanning } from '../shared/studyWorkload';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import type { AcademicActivity, Assessment, Course, StudentContext } from '../shared/types';

const timezone = 'America/Toronto';
const ts = (day: string, clock: string) => {
  const [h, m] = clock.split(':').map(Number);
  return new Date(instant(day, h * 60 + m, timezone)).toISOString();
};

import { fall2026Semester } from './fall2026-fixture';

function summarizeScenario(name: string, state: StudentContext, horizonEnd = state.semester.end) {
  const out = forecastWorkload(state);
  const plan = allocate(state, state.today, horizonEnd);
  validateSchedule(state, plan.sessions, new Set(plan.sessions.filter(s => s.date >= state.today).map(s => s.date)));
  const future = plan.sessions.filter(s => s.status === 'planned' && s.date >= state.today);
  const week1End = calendarDay(state.today, 6);
  const week1Min = future.filter(s => s.date <= week1End).reduce((n, s) => n + s.durationMinutes, 0);
  const weekendSessions = future.filter(s => calendarWeekday(s.date) >= 6).length;
  const forecastMissing = out.items.reduce((n, i) => n + i.missing, 0);
  const checkFit = out.items.filter(i => i.status === 'check-fit').length;
  const provisional = out.items.filter(i => i.provisional).length;
  const tight = out.items.filter(i => i.status === 'tight').length;
  return {
    scenario: name, openItems: out.items.length, forecastMissing, allocatorUnscheduled: plan.unscheduledMinutes,
    checkFit, tight, provisional, week1Minutes: week1Min, totalSessions: future.length, weekendSessions
  };
}

const realisticScenarios: [string, () => StudentContext, string | undefined][] = [
  ['full 5-course semester (quiet start -> midterms -> crunch -> finals)', () => fall2026Semester(), undefined],
  ['midterm crunch with irregular shifts and roster horizon', () => {
    const s = fall2026Semester();
    s.today = '2026-10-12';
    s.profile.workSchedule = { knownThrough: '2026-10-25' };
    for (const day of ['2026-10-13', '2026-10-15', '2026-10-19', '2026-10-21']) {
      s.commitments.push({ id: 'shift-' + day, title: 'Retail shift', category: 'work', start: ts(day, '11:00'), end: ts(day, '16:00') });
    }
    return s;
  }, '2026-11-01'],
  ['reduced availability and tighter weekly cap exposes early shortages', () => {
    const s = fall2026Semester();
    s.today = '2026-11-02';
    s.profile.studyWorkload!.weeklyMinutes = 480;
    s.availability = s.availability.filter(w => w.weekday <= 4);
    return s;
  }, undefined],
  ['unexpectedly slow textbook reading and struggling assignment', () => {
    const s = fall2026Semester();
    s.today = '2026-10-05';
    s.assessments = [
      { id: 'r1', courseId: 'history', title: 'Reader Ch 1', dueDate: '2026-10-01', weightPercent: 5, gradePercent: null, workload: { activity: 'reading', quantity: 20, source: 'Urban Reader' } },
      { id: 'r2', courseId: 'history', title: 'Reader Ch 2', dueDate: '2026-10-03', weightPercent: 5, gradePercent: null, workload: { activity: 'reading', quantity: 20, source: 'Urban Reader' } },
      { id: 'r3', courseId: 'history', title: 'Reader Ch 3', dueDate: '2026-10-09', weightPercent: 5, gradePercent: null, workload: { activity: 'reading', quantity: 30, source: 'Urban Reader' } },
      { id: 'hard', courseId: 'computing', title: 'Recursion assignment', dueDate: '2026-10-09', weightPercent: 15, gradePercent: null, estimatedStudyMinutes: 120 }
    ];
    s.sessions = [
      { id: 'sr1', courseId: 'history', assessmentId: 'r1', title: 'Read', date: '2026-10-01', status: 'completed', mode: 'flexible', durationMinutes: 160 },
      { id: 'sr2', courseId: 'history', assessmentId: 'r2', title: 'Read', date: '2026-10-03', status: 'completed', mode: 'flexible', durationMinutes: 160 },
      { id: 'sh1', courseId: 'computing', assessmentId: 'hard', title: 'Work', date: '2026-10-05', status: 'completed', mode: 'flexible', durationMinutes: 60 }
    ];
    s.logs = [
      { id: 'lr1', sessionId: 'sr1', date: '2026-10-01', status: 'completed', outcome: 'finished', actualMinutes: 160, pagesRead: 20 },
      { id: 'lr2', sessionId: 'sr2', date: '2026-10-03', status: 'completed', outcome: 'finished', actualMinutes: 160, pagesRead: 20 },
      { id: 'lh1', sessionId: 'sh1', date: '2026-10-05', status: 'completed', outcome: 'struggling', actualMinutes: 60, remainingMinutes: 150 }
    ];
    s.profile.studyWorkload!.weeklyMinutes = 300;
    return s;
  }, '2026-10-11']
];

for (const [name, build, horizon] of realisticScenarios) {
  console.log(JSON.stringify(summarizeScenario(name, build(), horizon)));
}

// Synthetic stress benchmark (excludes storage, HTTP, rendering and process startup).
const s = createSeed();
s.today = calendarDay(s.semester.start, 28);
s.assessments = Array.from({ length: 80 }, (_, i) => {
  const course = s.courses[i % s.courses.length];
  const dueDate = calendarDay(s.today, 4 + Math.floor(i / 4) * 3);
  return {
    id: 'task-' + i, courseId: course.id, title: i % 3 === 0 ? 'Problem set' : 'Essay', dueDate, weightPercent: 5, gradePercent: null,
    workload: { releaseDate: calendarDay(dueDate, -14) }
  };
});
s.logs = []; s.sessions = [];
for (let i = 0; i < 100; i++) {
  const a = s.assessments[i % 80], id = 'prior-' + i, due = calendarDay(s.today, -1 - i % 24);
  s.assessments.push({ ...a, id, dueDate: due, workload: {}, gradePercent: 75 });
  for (let k = 0; k < 4; k++) {
    const date = calendarDay(due, k - 3), sessionId = id + '-' + k;
    s.sessions.push({ id: sessionId, courseId: a.courseId, assessmentId: id, title: a.title, date, status: 'completed', durationMinutes: 30, mode: 'flexible' });
    s.logs.push({ id: 'report-' + sessionId, sessionId, date, status: 'completed', outcome: k === 3 ? 'finished' : 'progress', actualMinutes: i % 3 === 0 ? 25 : 35 });
  }
}
const measure = (fn: () => unknown) => {
  fn();
  const times = Array.from({ length: 15 }, () => { const start = performance.now(); fn(); return performance.now() - start; }).sort((a, b) => a - b);
  return { medianMs: Number(times[7].toFixed(1)), maximumMs: Number(times.at(-1)!.toFixed(1)) };
};
const outlook = forecastWorkload(s);
console.log(JSON.stringify({
  benchmark: 'stress',
  days: Math.round((Date.parse(s.semester.end) - Date.parse(s.today)) / 86400000) + 1,
  openTasks: outlook.items.length, historicalReports: s.logs.length, forecast: measure(() => forecastWorkload(s)),
  twoWeekPlan: measure(() => allocate(s, s.today, calendarDay(s.today, 13))), responseBytes: Buffer.byteLength(JSON.stringify(outlook))
}));
