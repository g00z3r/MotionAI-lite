import { defaultStudyPlanning } from '../shared/studyWorkload';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { academicOccurrences, calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import type { AcademicActivity, Assessment, Course, StudentContext } from '../shared/types';
import { openStore } from '../server/core/store';
import { allocate, validateSchedule } from '../server/features/academic/engine';

const timezone = 'America/Toronto';
const semester = { id: 'fall-2026', label: 'Fall 2026 Demo', start: '2026-09-01', end: '2026-12-18' };
const teachingStart = '2026-09-02';
const teachingEnd = '2026-12-04';
const date = (monthAndDay: string) => `2026-${monthAndDay}`;
const timestamp = (day: string, clock: string) => {
  const [hour, minute] = clock.split(':').map(Number);
  return new Date(instant(day, hour * 60 + minute, timezone)).toISOString();
};

function course(id: string, code: string, name: string, color: string, difficulty: number, confidence: number): Course {
  return { id, code, name, color, difficulty, confidence, currentGrade: 0, targetGrade: 85,
    details: { term: 'Fall 2026', delivery: 'In person', gradingMode: 'weighted' } };
}

function meeting(course: Course, kind: 'lecture' | 'tutorial' | 'lab', weekdays: number[],
  startTime: string, endTime: string, location: string, startDate = teachingStart, intervalWeeks = 1): AcademicActivity {
  const label = { lecture: 'Lecture', tutorial: 'Tutorial', lab: 'Lab' }[kind];
  return { id: `${course.id}-${kind}`, courseId: course.id, kind, title: `${course.code} ${label}`,
    confirmed: true, optional: false, location,
    schedule: { startDate, endDate: teachingEnd, weekdays, startTime, endTime, intervalWeeks } };
}

type AssessmentRow = [id: string, title: string, day: string, weight: number, effort: number,
  examTime?: [start: string, end: string]];

function assessments(course: Course, rows: AssessmentRow[]): Assessment[] {
  return rows.map(([id, title, day, weightPercent, estimatedStudyMinutes, examTime]) => {
    const dueDate = date(day);
    return { id: `${course.id}-${id}`, courseId: course.id, title, dueDate, weightPercent, estimatedStudyMinutes,
      gradePercent: null, ...(examTime && { start: timestamp(dueDate, examTime[0]), end: timestamp(dueDate, examTime[1]) }) };
  });
}

const calculus = course('calculus', 'MATH 135', 'Calculus I', '#6659ce', 4, 3);
const computing = course('computing', 'CS 110', 'Introduction to Programming', '#278574', 4, 3);
const biology = course('biology', 'BIOL 120', 'Ecology and Evolution', '#527c3c', 3, 4);
const history = course('history', 'HIST 150', 'Cities in Modern History', '#a26036', 3, 3);
const philosophy = course('philosophy', 'PHIL 104', 'Introduction to Ethics', '#4675ad', 3, 4);
const courses = [calculus, computing, biology, history, philosophy];

const state: StudentContext = {
  revision: 0, semester, today: semester.start,
  profile: { id: 'demo-student', name: 'Alex Morgan', timezone, semesterStart: semester.start, semesterEnd: semester.end,
    preferredSessionMinutes: 80, studyPreference: 'afternoon', classGapStudy: { enabled: true, weekdays: [1, 2, 3, 4, 5] },
    studyPlanning: structuredClone(defaultStudyPlanning),
    studyWorkload: { weeklyMinutes: 720, dailyMinutes: 180, latestFinish: '19:30', restDays: [6, 7],
      protectedEvenings: [5], minimumBreak: 10 } },
  courses,
  goals: courses.map(c => ({ id: `goal-${c.id}`, courseId: c.id, targetGrade: c.targetGrade, weeklyMinutes: 60 })),
  availability: [
    { id: 'mon', weekday: 1, startTime: '11:00', endTime: '17:30' },
    { id: 'tue', weekday: 2, startTime: '11:00', endTime: '18:30' },
    { id: 'wed', weekday: 3, startTime: '11:00', endTime: '17:30' },
    { id: 'thu', weekday: 4, startTime: '11:00', endTime: '18:30' },
    { id: 'fri', weekday: 5, startTime: '10:30', endTime: '15:30' }
  ],
  academicVersion: 1,
  academicActivities: [
    meeting(calculus, 'lecture', [1, 3, 5], '09:30', '10:20', 'Newton Hall 205'),
    meeting(calculus, 'tutorial', [2], '13:30', '14:20', 'Newton Hall 112', date('09-08')),
    meeting(computing, 'lecture', [1, 3], '13:00', '14:20', 'Innovation Centre 210'),
    meeting(computing, 'lab', [4], '15:00', '16:50', 'Innovation Centre 034', date('09-10')),
    meeting(biology, 'lecture', [2, 4], '09:30', '10:50', 'Life Sciences 102'),
    meeting(biology, 'lab', [3], '15:00', '17:50', 'Life Sciences 215', date('09-09'), 2),
    meeting(history, 'lecture', [2, 4], '11:30', '12:50', 'Founders Hall 118'),
    meeting(history, 'tutorial', [5], '11:30', '12:20', 'Founders Hall 208', date('09-11')),
    meeting(philosophy, 'lecture', [1, 3], '10:30', '11:50', 'West Hall 104'),
    meeting(philosophy, 'tutorial', [5], '13:30', '14:20', 'West Hall 229', date('09-11'))
  ],
  academicExceptions: [
    { id: 'labour-day', title: 'Labour Day teaching closure', kind: 'cancellation', startDate: date('09-07'), endDate: date('09-07') },
    { id: 'reading-week', title: 'Fall reading week', kind: 'week', startDate: date('10-12'), endDate: date('10-16') }
  ],
  assessments: [
    ...assessments(calculus, [
      ['limits', 'Limits and continuity problem set', '09-16', 7, 120],
      ['derivatives', 'Derivatives quiz', '09-28', 5, 55],
      ['rates', 'Related rates problem set', '10-07', 8, 150],
      ['midterm', 'Calculus midterm', '10-21', 25, 255, ['18:00', '19:30']],
      ['optimization', 'Optimization problem set', '11-06', 10, 150],
      ['integrals', 'Integration quiz', '11-26', 5, 65],
      ['final', 'Calculus final exam', '12-09', 40, 330, ['09:00', '12:00']]
    ]),
    ...assessments(computing, [
      ['setup', 'Programming environment setup quiz', '09-04', 3, 30],
      ['loops', 'Loops and functions assignment', '09-25', 10, 160],
      ['files', 'Files and data assignment', '10-08', 12, 205],
      ['midterm', 'Programming midterm', '10-22', 20, 240, ['17:30', '19:00']],
      ['testing', 'Unit testing assignment', '11-13', 10, 130],
      ['project', 'Transit data explorer project', '12-02', 20, 330],
      ['final', 'Programming final exam', '12-15', 25, 300, ['14:00', '16:30']]
    ]),
    ...assessments(biology, [
      ['population', 'Population sampling lab worksheet', '09-21', 8, 90],
      ['selection', 'Natural selection quiz', '10-01', 7, 60],
      ['midterm', 'Ecology midterm', '10-20', 25, 230, ['17:00', '18:30']],
      ['report', 'Biodiversity field lab report', '11-09', 15, 210],
      ['phylogeny', 'Phylogenetic trees lab assignment', '11-23', 10, 110],
      ['final', 'Ecology and evolution final exam', '12-11', 35, 290, ['13:30', '16:00']]
    ]),
    ...assessments(history, [
      ['source', 'Street map primary source analysis', '09-24', 15, 150],
      ['midterm', 'Modern cities midterm', '10-27', 20, 210, ['17:00', '18:30']],
      ['bibliography', 'Annotated bibliography on housing reform', '11-05', 15, 160],
      ['essay', 'Housing reform comparative essay', '11-27', 30, 340],
      ['final', 'Modern cities final exam', '12-17', 20, 210, ['09:00', '11:00']]
    ]),
    ...assessments(philosophy, [
      ['arguments', 'Identifying arguments quiz', '09-18', 5, 50],
      ['utilitarianism', 'Utilitarianism response paper', '10-02', 15, 160],
      ['midterm', 'Ethical theories midterm', '10-30', 20, 190, ['15:30', '17:00']],
      ['case', 'Informed consent case analysis', '11-12', 15, 180],
      ['essay', 'Distributive justice essay', '12-04', 20, 290],
      ['final', 'Ethics final exam', '12-14', 25, 240, ['09:00', '11:00']]
    ])
  ],
  documents: [], syllabusImports: [], commitments: [], sessions: [], logs: [], checkIns: [], proposals: []
};

for (const c of courses) {
  assert.equal(state.assessments.filter(a => a.courseId === c.id).reduce((sum, a) => sum + a.weightPercent, 0), 100, c.code);
}
const classes = academicOccurrences(state, semester.start, semester.end);
const fixed = [...classes, ...state.assessments.filter(a => a.start && a.end)]
  .sort((a, b) => a.start!.localeCompare(b.start!));
for (let i = 1; i < fixed.length; i++) {
  assert.ok(fixed[i - 1].end! <= fixed[i].start!, `Overlap: ${fixed[i - 1].title} and ${fixed[i].title}`);
}

state.sessions = allocate(state, semester.start, semester.end).sessions;
assert.ok(state.sessions.length > 0);
validateSchedule(state, state.sessions, new Set(state.sessions.map(s => s.date)));
const load = new Map<string, number>();
for (const session of state.sessions) {
  const monday = calendarDay(session.date, 1 - calendarWeekday(session.date));
  load.set(monday, (load.get(monday) ?? 0) + session.durationMinutes);
}

// Exclusive directory creation keeps existing demos, databases, and uploads out of this write.
const directory = resolve(process.argv[2] ?? 'data/fall-2026-demo');
await mkdir(directory);
const filename = join(directory, 'db.json');
const store = await openStore(filename);
await store.mutate(saved => Object.assign(saved, state));
assert.deepEqual((await openStore(filename)).read(), store.read());
console.log(`Saved ${courses.length} courses, ${classes.length} classes, ${state.assessments.length} assessments and ${state.sessions.length} study sessions to ${filename}`);
console.table([...load].map(([weekOf, minutes]) => ({ weekOf, minutes })));
