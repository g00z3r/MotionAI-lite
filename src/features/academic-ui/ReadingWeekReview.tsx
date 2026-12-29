import { displayCourseCode } from '../../../shared/courseIdentity';
import { useState } from 'react';
import { semesterBreakSuggestions } from '../../../shared/academicCalendar';
import type { StudentContext } from '../../../shared/types';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import { displayCourseTime } from '../../../shared/courseSource';
import { dateInput, shortDate } from './workspaceDates';

export function ReadingWeekReview({ s, save, busy }: { s: StudentContext; save: Save; busy: boolean }) {
  const [review, setReview] = useState('');
  const [hidden, setHidden] = useState<string[]>([]);
  const key = (item: { startDate: string; endDate: string }) => s.semester.id + ':' + item.startDate + ':' + item.endDate;
  const declined = (id: string) => {
    if (hidden.includes(id)) return true;
    try { return localStorage.getItem('motion-reading-week:' + id) === 'declined'; } catch { return false; }
  };
  const proposal = semesterBreakSuggestions(s).find(item => !declined(key(item)));
  if (!proposal) return null;
  const id = key(proposal);
  const open = review === id;
  return <section className="workspace-section reading-week-review" aria-label="Reading week review">
    <div className="section-heading"><div><h2>Reading week</h2>
      <p>{shortDate(proposal.startDate)} to {shortDate(proposal.endDate)} · {proposal.classes.length} class meetings to review</p></div>
      {!open && <button className="secondary" onClick={() => setReview(id)}>Review classes</button>}
    </div>
    {open && <>
      <p>Named in {proposal.courseIds.map(courseId => displayCourseCode(s.courses.find(course => course.id === courseId)?.code)).filter(Boolean).join(', ')}.</p>
      <ul className="reading-week-meetings">{proposal.classes.map(item => <li key={item.id}>
        <strong>{displayCourseCode(s.courses.find(course => course.id === item.courseId)?.code)}</strong> · {item.title} · {shortDate(item.date)} · {displayCourseTime(dateInput(item.start, s.profile.timezone).slice(11))}
      </li>)}</ul>
      <div className="form-actions">
        <button disabled={busy} onClick={() => void save(() => services.saveTeachingException({
          sourceRevision: s.revision,
          exception: { title: 'Reading week', kind: 'week', startDate: proposal.startDate, endDate: proposal.endDate }
        }), 'Reading week added.').catch(() => {})}>Confirm reading week</button>
        <button className="text-button" disabled={busy} onClick={() => {
          try { localStorage.setItem('motion-reading-week:' + id, 'declined'); } catch {}
          setReview(''); setHidden(previous => [...previous, id]);
        }}>Keep my classes</button>
      </div>
    </>}
  </section>;
}
