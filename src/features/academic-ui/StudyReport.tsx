import { useState } from 'react';
import type { StudentContext, StudyOutcome, StudyReport as Report } from '../../../shared/types';
import { studyOutcomeLabels } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import { monthDay } from './workspaceDates';

export function StudyReport({ s, checkIn, save, done, initialSession }: {
  s: StudentContext; checkIn: boolean; save: Save; done: () => void; initialSession?: string;
}) {
  const [selected, setSelected] = useState(initialSession || '');
  const [outcomes, setOutcomes] = useState<Record<string, StudyOutcome | ''>>({});
  const [pending, setPending] = useState(false);
  const sessions = s.sessions.filter(session => session.date <= s.today && session.status === 'planned')
    .sort((a, b) => b.date.localeCompare(a.date));
  const today = sessions.filter(session => session.date === s.today);
  const active = sessions.find(session => session.id === selected);
  const relevant = checkIn ? today : active ? [active] : [];
  const courseCode = (id: string) => s.courses.find(course => course.id === id)?.code;
  const minutes = s.logs.filter(log => log.date === s.today).reduce((sum, log) => sum + log.actualMinutes, 0);
  return <form className="workflow" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reports = relevant.flatMap((session): Report[] => {
      const outcome = outcomes[session.id] || (!checkIn ? 'progress' : '');
      if (!outcome) return [];
      const skipped = outcome === 'skipped';
      return [{ sessionId: session.id, status: skipped ? 'missed' : 'completed', outcome,
        actualMinutes: skipped ? 0 : Number(form.get(session.id)) }];
    });
    if (!checkIn && !reports.length) return;
    const confidence = Object.fromEntries(s.courses.flatMap(course => {
      const value = form.get('confidence:' + course.id);
      return value ? [[course.id, Number(value)]] : [];
    }));
    setPending(true);
    try {
      await save(() => checkIn
        ? services.submitCheckIn({ date: s.today, reports, confidence, note: String(form.get('note') || '') })
        : services.logStudySession(reports[0]), checkIn ? 'Check-in saved.' : 'Study reported.');
      done();
    } catch {} finally { setPending(false); }
  }}>
    {checkIn ? <p>{minutes} min reported today · {today.length} sessions to report</p> : !initialSession && sessions.length > 0 &&
      <label>Session<select required value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose a session</option>
        {sessions.map(session => <option value={session.id} key={session.id}>
          {monthDay(session.date)} · {courseCode(session.courseId)} {session.title} · {session.durationMinutes} min
        </option>)}
      </select></label>}
    {!(checkIn ? today : sessions).length && <p>No sessions to report {checkIn ? 'today.' : 'yet.'}</p>}
    {relevant.map(session => {
      const result = outcomes[session.id] || (!checkIn ? 'progress' : '');
      return <fieldset key={session.id}>
        <legend>{courseCode(session.courseId)} · {session.title}</legend>
        <label>Result<select value={result} onChange={event =>
          setOutcomes({ ...outcomes, [session.id]: event.target.value as StudyOutcome | '' })}>
          {checkIn && <option value="">Leave unreported</option>}
          {Object.entries(studyOutcomeLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        {result && result !== 'skipped' && <label>Time studied (minutes)<input required name={session.id} type="number" min={0} max={10080} defaultValue={session.durationMinutes}/></label>}
        {result === 'finished' && session.assessmentId && <p>Use this when you’re done preparing or working on this assessment.</p>}
      </fieldset>;
    })}
    {checkIn && <details><summary>Add a note or update course confidence</summary>
      <div className="form-grid">{s.courses.map(course => <label key={course.id}>{course.code} · current {course.confidence}/5
        <select name={'confidence:' + course.id}><option value="">Keep current</option>
          {[1, 2, 3, 4, 5].map(value => <option key={value}>{value}</option>)}
        </select>
      </label>)}</div>
      <label>Note<textarea name="note" maxLength={2000}/></label>
    </details>}
    <button disabled={pending || (!checkIn && !active)}>{pending ? 'Saving…' : checkIn ? 'Save check-in' : 'Save study report'}</button>
  </form>;
}
