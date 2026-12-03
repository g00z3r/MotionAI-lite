import type { StudentContext, StudySession } from '../../shared/types';
import { localParts } from '../../shared/calendarTime';
import { randomUUID } from 'node:crypto';

export function emptyProfile(now: number, timezone: string): StudentContext {
  const today = localParts(now, timezone).date;
  const end = new Date(Date.parse(`${today}T00:00Z`) + 120 * 86400000).toISOString().slice(0, 10);
  return {
    semester: { id: randomUUID(), label: 'My semester', start: today, end },
    profile: { id: randomUUID(), name: 'Student', timezone, semesterStart: today, semesterEnd: end, preferredSessionMinutes: 45, studyPreference: 'afternoon' },
    revision: 0, today, documents: [], courses: [], assessments: [], goals: [], availability: [],
    commitments: [], sessions: [], logs: [], checkIns: [], proposals: [], academicVersion: 1,
    academicActivities: [], academicExceptions: [], syllabusImports: []
  };
}
export const DEMO_MIDTERM_TIMES: Record<string, { dueDate: string; start: string; end: string }> = {
  'midterm-calculus': { dueDate: '2026-10-23', start: '2026-10-23T10:00:00-04:00', end: '2026-10-23T12:00:00-04:00' },
  'midterm-cs': { dueDate: '2026-10-24', start: '2026-10-24T13:00:00-04:00', end: '2026-10-24T15:00:00-04:00' },
  'midterm-psych': { dueDate: '2026-10-25', start: '2026-10-25T10:00:00-04:00', end: '2026-10-25T11:30:00-04:00' },
  'midterm-physics': { dueDate: '2026-10-26', start: '2026-10-26T14:00:00-04:00', end: '2026-10-26T16:00:00-04:00' }
};

export function createSeed(): StudentContext {
  const courses = [
    { id: 'calculus', code: 'MATH 201', name: 'Calculus II', color: '#7a6cf0', difficulty: 4, confidence: 2, currentGrade: 72, targetGrade: 85 },
    { id: 'cs', code: 'CS 210', name: 'Data Structures', color: '#3e9986', difficulty: 4, confidence: 4, currentGrade: 86, targetGrade: 90 },
    { id: 'psych', code: 'PSY 101', name: 'Cognitive Psychology', color: '#d3944e', difficulty: 2, confidence: 4, currentGrade: 82, targetGrade: 85 },
    { id: 'physics', code: 'PHYS 110', name: 'Mechanics', color: '#508cce', difficulty: 5, confidence: 3, currentGrade: 75, targetGrade: 82 }
  ];
  const sessions: StudySession[] = courses.flatMap((c, i) => [
    { id: `past-${c.id}`, courseId: c.id, date: '2026-10-18', mode: 'flexible', durationMinutes: 45, status: 'completed', title: 'Review notes' },
    { id: `today-${c.id}`, courseId: c.id, date: '2026-10-19', mode: 'timed', start: `2026-10-19T${14+i}:00:00-04:00`, end: `2026-10-19T${14+i}:45:00-04:00`, durationMinutes: 45, status: 'planned', title: 'Practice and review' },
    { id: `future-${c.id}`, courseId: c.id, date: '2026-10-20', mode: 'flexible', durationMinutes: 60, status: 'planned', title: 'Prepare for assessment' }
  ]);
  return { semester: { id: 'fall-2026', label: 'Fall 2026', start: '2026-09-08', end: '2026-12-18' }, documents: [], revision: 0, today: '2026-10-19', profile: { id: 'demo-student', name: 'Alex Morgan', timezone: 'America/Toronto', semesterStart: '2026-09-08', semesterEnd: '2026-12-18', preferredSessionMinutes: 45, studyPreference: 'afternoon' }, courses,
    assessments: courses.flatMap((c, i) => {
      const midtermId = `midterm-${c.id}`;
      const sample = DEMO_MIDTERM_TIMES[midtermId];
      return [{ id: `quiz-${c.id}`, courseId: c.id, title: 'Quiz 1', dueDate: '2026-10-12', weightPercent: 20, gradePercent: c.currentGrade }, { id: midtermId, courseId: c.id, title: 'Midterm', dueDate: `2026-10-${23+i}`, ...(sample ? { start: sample.start, end: sample.end } : {}), weightPercent: 30, gradePercent: null }, { id: `final-${c.id}`, courseId: c.id, title: 'Final exam', dueDate: `2026-12-${10+i}`, weightPercent: 50, gradePercent: null }];
    }),
    goals: courses.map(c => ({ id: `goal-${c.id}`, courseId: c.id, targetGrade: c.targetGrade, weeklyMinutes: 240 })),
    availability: Array.from({ length: 7 }, (_, i) => ({ id: `availability-${i}`, weekday: i+1, startTime: '14:00', endTime: '20:00' })),
    commitments: [{ id: 'seminar', title: 'Research seminar', start: '2026-10-20T12:00:00-04:00', end: '2026-10-20T13:00:00-04:00' }, { id: 'work', title: 'Campus café shift', start: '2026-10-21T17:00:00-04:00', end: '2026-10-21T20:00:00-04:00' }], sessions,
    logs: courses.map(c => ({ id: `log-${c.id}`, sessionId: `past-${c.id}`, date: '2026-10-18', actualMinutes: 45, status: 'completed', confidence: c.confidence })), checkIns: [], proposals: [] };
}
