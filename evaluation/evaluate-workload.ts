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

function fall2026Semester(): StudentContext {
  const semester = { id: 'fall-2026', label: 'Fall 2026', start: '2026-09-01', end: '2026-12-18' };
  const course = (id: string, code: string, name: string, difficulty: number, confidence: number): Course => ({
    id, code, name, color: '#6659ce', difficulty, confidence, currentGrade: 0, targetGrade: 85,
    details: { term: 'Fall 2026', delivery: 'In person', gradingMode: 'weighted' }
  });
  const meeting = (c: Course, kind: 'lecture' | 'tutorial' | 'lab', weekdays: number[], startTime: string, endTime: string, startDate = '2026-09-02', intervalWeeks = 1): AcademicActivity => ({
    id: c.id + '-' + kind, courseId: c.id, kind, title: c.code + ' ' + kind, confirmed: true, optional: false,
    schedule: { startDate, endDate: '2026-12-04', weekdays, startTime, endTime, intervalWeeks }
  });
  const calculus = course('calculus', 'MATH 135', 'Calculus I', 4, 3);
  const computing = course('computing', 'CS 110', 'Intro CS', 4, 3);
  const biology = course('biology', 'BIOL 120', 'Ecology', 3, 4);
  const history = course('history', 'HIST 150', 'Modern Cities', 3, 3);
  const philosophy = course('philosophy', 'PHIL 104', 'Ethics', 3, 4);
  const courses = [calculus, computing, biology, history, philosophy];
  const mk = (c: Course, rows: [string, string, string, number, number | undefined, [string, string]?][]): Assessment[] =>
    rows.map(([id, title, day, weightPercent, estimatedStudyMinutes, examTime]) => {
      const dueDate = '2026-' + day;
      return {
        id: c.id + '-' + id, courseId: c.id, title, dueDate, weightPercent, gradePercent: null,
        ...(estimatedStudyMinutes !== undefined && { estimatedStudyMinutes }),
        ...(examTime && { start: ts(dueDate, examTime[0]), end: ts(dueDate, examTime[1]) })
      };
    });
  return {
    revision: 0, semester, today: semester.start,
    profile: {
      id: 'eval-student', name: 'Alex Morgan', timezone, semesterStart: semester.start, semesterEnd: semester.end,
      preferredSessionMinutes: 80, studyPreference: 'afternoon', classGapStudy: { enabled: true, weekdays: [1, 2, 3, 4, 5] },
      studyPlanning: structuredClone(defaultStudyPlanning),
      studyWorkload: { weeklyMinutes: 720, dailyMinutes: 180, latestFinish: '19:30', restDays: [6, 7], protectedEvenings: [5], minimumBreak: 10 }
    },
    courses,
    goals: courses.map(c => ({ id: 'goal-' + c.id, courseId: c.id, targetGrade: 85, weeklyMinutes: 60 })),
    availability: [
      { id: 'mon', weekday: 1, startTime: '11:00', endTime: '17:30' },
      { id: 'tue', weekday: 2, startTime: '11:00', endTime: '18:30' },
      { id: 'wed', weekday: 3, startTime: '11:00', endTime: '17:30' },
      { id: 'thu', weekday: 4, startTime: '11:00', endTime: '18:30' },
      { id: 'fri', weekday: 5, startTime: '10:30', endTime: '15:30' }
    ],
    academicVersion: 1,
    academicActivities: [
      meeting(calculus, 'lecture', [1, 3, 5], '09:30', '10:20'), meeting(calculus, 'tutorial', [2], '13:30', '14:20', '2026-09-08'),
      meeting(computing, 'lecture', [1, 3], '13:00', '14:20'), meeting(computing, 'lab', [4], '15:00', '16:50', '2026-09-10'),
      meeting(biology, 'lecture', [2, 4], '09:30', '10:50'), meeting(biology, 'lab', [3], '15:00', '17:50', '2026-09-09', 2),
      meeting(history, 'lecture', [2, 4], '11:30', '12:50'), meeting(history, 'tutorial', [5], '11:30', '12:20', '2026-09-11'),
      meeting(philosophy, 'lecture', [1, 3], '10:30', '11:50'), meeting(philosophy, 'tutorial', [5], '13:30', '14:20', '2026-09-11')
    ],
    academicExceptions: [
      { id: 'labour-day', title: 'Labour Day', kind: 'cancellation', startDate: '2026-09-07', endDate: '2026-09-07' },
      { id: 'reading-week', title: 'Reading week', kind: 'week', startDate: '2026-10-12', endDate: '2026-10-16' }
    ],
    assessments: [
      ...mk(calculus, [['limits', 'Limits problem set', '09-16', 7, 120], ['derivatives', 'Derivatives quiz', '09-28', 5, 55], ['rates', 'Related rates problem set', '10-07', 8, 150], ['midterm', 'Calculus midterm', '10-21', 25, 255, ['18:00', '19:30']], ['optimization', 'Optimization problem set', '11-06', 10, 150], ['integrals', 'Integration quiz', '11-26', 5, 65], ['final', 'Calculus final exam', '12-09', 40, 330, ['09:00', '12:00']]]),
      ...mk(computing, [['setup', 'Setup quiz', '09-04', 3, 30], ['loops', 'Loops assignment', '09-25', 10, 160], ['files', 'Files assignment', '10-08', 12, 205], ['midterm', 'Programming midterm', '10-22', 20, 240, ['17:30', '19:00']], ['testing', 'Unit testing assignment', '11-13', 10, 130], ['project', 'Transit project', '12-02', 20, 330], ['final', 'Programming final exam', '12-15', 25, 300, ['14:00', '16:30']]]),
      ...mk(biology, [['population', 'Population lab worksheet', '09-21', 8, 90], ['selection', 'Natural selection quiz', '10-01', 7, 60], ['midterm', 'Ecology midterm', '10-20', 25, 230, ['17:00', '18:30']], ['report', 'Biodiversity lab report', '11-09', 15, 210], ['phylogeny', 'Phylogeny lab', '11-23', 10, 110], ['final', 'Ecology final exam', '12-11', 35, 290, ['13:30', '16:00']]]),
      ...mk(history, [['source', 'Street map analysis', '09-24', 15, 150], ['midterm', 'Modern cities midterm', '10-27', 20, 210, ['17:00', '18:30']], ['bibliography', 'Annotated bibliography', '11-05', 15, 160], ['essay', 'Housing reform essay', '11-27', 30, 340], ['final', 'Modern cities final exam', '12-17', 20, 210, ['09:00', '11:00']]]),
      ...mk(philosophy, [['arguments', 'Arguments quiz', '09-18', 5, 50], ['utilitarianism', 'Utilitarianism paper', '10-02', 15, 160], ['midterm', 'Ethical theories midterm', '10-30', 20, 190, ['15:30', '17:00']], ['case', 'Informed consent case', '11-12', 15, 180], ['essay', 'Distributive justice essay', '12-04', 20, 290], ['final', 'Ethics final exam', '12-14', 25, 240, ['09:00', '11:00']]])
    ],
    documents: [], syllabusImports: [], commitments: [], sessions: [], logs: [], checkIns: [], proposals: []
  };
}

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
