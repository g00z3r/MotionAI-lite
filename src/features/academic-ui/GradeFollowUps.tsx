import { displayCourseCode } from '../../../shared/courseIdentity';
import { useState } from 'react';
import { calendarDay } from '../../../shared/academicCalendar';
import type { Assessment, StudentContext } from '../../../shared/types';
import { monthDay } from './workspaceDates';

const waitDays = 7;
const followUpDays = 42;
const snoozeDays = 7;
const limit = 2;
type Snoozes = Record<string, string>;
const snoozeKey = (s: StudentContext) => 'motion:grade-follow-ups:' + s.semester.id;
const itemKey = (item: Assessment) => item.id + ':' + item.dueDate;

export function readGradeSnoozes(s: StudentContext): Snoozes {
  try {
    const value = JSON.parse(localStorage.getItem(snoozeKey(s)) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export function gradeFollowUps(s: StudentContext, date: string, snoozes: Snoozes): Assessment[] {
  const earliest = calendarDay(date, -followUpDays);
  const latest = calendarDay(date, -waitDays);
  return s.assessments.filter(item => item.gradePercent === null && item.deadlineStatus !== 'tentative' &&
    item.dueDate >= earliest && item.dueDate <= latest && !(snoozes[itemKey(item)] > date))
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate) || a.title.localeCompare(b.title)).slice(0, limit);
}

export function GradeFollowUps({ s, grade }: { s: StudentContext; grade: (id: string) => void }) {
  const [snoozes, setSnoozes] = useState(() => readGradeSnoozes(s));
  const items = gradeFollowUps(s, s.today, snoozes);
  if (!items.length) return null;

  function snooze(item: Assessment) {
    const next = Object.fromEntries(Object.entries(snoozes).filter(([, until]) => until > s.today));
    next[itemKey(item)] = calendarDay(s.today, snoozeDays);
    try { localStorage.setItem(snoozeKey(s), JSON.stringify(next)); } catch {}
    setSnoozes(next);
  }

  return <section className="grade-follow-ups" aria-label="Grade follow-ups">
    <h2>Grades to check</h2>
    {items.map(item => <div className="follow-up-row" key={item.id}>
      <div><strong>{item.title}</strong><p>{displayCourseCode(s.courses.find(course => course.id === item.courseId)?.code)} · Due {monthDay(item.dueDate)}</p></div>
      <div className="form-actions">
        <button className="secondary" onClick={() => grade(item.id)}>Record grade</button>
        <button className="text-button" onClick={() => snooze(item)}>Not back yet</button>
      </div>
    </div>)}
  </section>;
}
