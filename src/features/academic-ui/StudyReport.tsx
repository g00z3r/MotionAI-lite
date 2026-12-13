import { useState } from 'react';
import type { StudentContext, StudyReport as Report } from '../../../shared/types';
import { services } from '../../api';

export function StudyReport({ s, checkIn, save, done }: {
  s: StudentContext;
  checkIn: boolean;
  save: (work: () => Promise<unknown>) => Promise<void>;
  done: () => void;
}) {
  const [selected, setSelected] = useState('');
  const [outcomes, setOutcomes] = useState<Record<string, Report['status'] | ''>>({});
  const [pending, setPending] = useState(false);
  const sessions = s.sessions.filter(session => session.date <= s.today && session.status === 'planned')
    .sort((a, b) => b.date.localeCompare(a.date));
  const today = sessions.filter(session => session.date === s.today);
  const active = sessions.find(session => session.id === selected);
  const relevant = checkIn ? today : active ? [active] : [];
  const courseCode = (id: string) => s.courses.find(course => course.id === id)?.code;
  const minutes = s.logs.filter(log => log.date === s.today).reduce((sum, log) => sum + log.actualMinutes, 0);
  const completed = s.sessions.filter(session => session.date === s.today && session.status === 'completed').length;
  const missed = s.sessions.filter(session => session.date === s.today && session.status === 'missed').length;
  return <form className="card workflow" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reports = relevant.flatMap(session => {
      const status = outcomes[session.id];
      return status ? [{ sessionId: session.id, status, actualMinutes: status === 'missed' ? 0 : Number(form.get(session.id)) }] : [];
    });
    const confidence = Object.fromEntries(s.courses.flatMap(course => {
      const value = form.get('confidence:' + course.id);
      return value ? [[course.id, Number(value)]] : [];
    }));
    setPending(true);
    try {
      await save(() => checkIn
        ? services.submitCheckIn({ date: s.today, reports, confidence, note: String(form.get('note') || '') })
        : services.logStudySession(reports[0]));
      done();
    } catch {
      // The workspace displays the service error and keeps the form open.
    } finally {
      setPending(false);
    }
  }}>
    <h3>{checkIn ? 'Evening briefing and check-in' : 'Log study'}</h3>
    {checkIn ? <p>{minutes} min logged today · {completed} completed · {missed} missed · {today.length} still unreported</p>
      : <label>Session<select required value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">Choose a session</option>
        {sessions.map(session => <option value={session.id} key={session.id}>
          {session.date} · {courseCode(session.courseId)} {session.title} · {session.durationMinutes} min
        </option>)}
      </select></label>}
    {!(checkIn ? today : sessions).length && <p>No unreported sessions {checkIn ? 'today.' : 'are available.'}</p>}
    {relevant.map(session => <fieldset key={session.id}>
      <legend>{courseCode(session.courseId)} {session.title} · {session.durationMinutes} min planned</legend>
      <label>Result<select required={!checkIn} value={outcomes[session.id] || ''} onChange={e =>
        setOutcomes({ ...outcomes, [session.id]: e.target.value as Report['status'] | '' })}>
        <option value="">{checkIn ? 'Leave unreported' : 'Choose a result'}</option>
        <option value="completed">Completed or partially completed</option><option value="missed">Missed</option>
      </select></label>
      {outcomes[session.id] === 'completed' && <label>Actual minutes<input required name={session.id} type="number" min={0} max={10080} /></label>}
    </fieldset>)}
    {checkIn && <>
      <details><summary>Update course confidence</summary>
        <div className="form-grid">{s.courses.map(course => <label key={course.id}>{course.code} · current {course.confidence}/5
          <select name={'confidence:' + course.id}><option value="">Keep current</option>
            {[1, 2, 3, 4, 5].map(value => <option key={value}>{value}</option>)}
          </select>
        </label>)}</div>
      </details>
      <label>Check-in note<textarea name="note" maxLength={2000}/></label>
    </>}
    <button disabled={pending || (!checkIn && (!active || !outcomes[active.id]))}>{checkIn ? 'Save check-in' : 'Save study report'}</button>
  </form>;
}
