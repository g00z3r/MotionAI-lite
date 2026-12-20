import { useState } from 'react';
import type { StudentContext, StudyOutcome, StudyReport as Report } from '../../../shared/types';
import { academicDeadlines } from '../../../shared/academicCalendar';
import { studyOutcomeLabels, workloadCategory } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import { monthDay } from './workspaceDates';

export function StudyReport({ s, checkIn, save, done, initialSession }: {
  s: StudentContext; checkIn: boolean; save: Save; done: (needsReview?: boolean) => void; initialSession?: string;
}) {
  const [selected, setSelected] = useState(initialSession || '');
  const [outcomes, setOutcomes] = useState<Record<string, StudyOutcome | ''>>({});
  const [pending, setPending] = useState(false);
  const sessions = s.sessions.filter(session => session.date <= s.today && session.status === 'planned')
    .sort((a, b) => b.date.localeCompare(a.date));
  const today = sessions.filter(session => session.date === s.today);
  const active = sessions.find(session => session.id === selected);
  const deadlines=academicDeadlines(s);
  const independent=!checkIn && !active ? deadlines.find(a=>'assessment:'+a.id===selected) : undefined;
  const relevant = checkIn ? today : active ? [active] : independent ? [{id:selected,courseId:independent.courseId,
    assessmentId:independent.id,title:independent.title,durationMinutes:undefined,purpose:undefined}] : [];
  const courseCode = (id: string) => s.courses.find(course => course.id === id)?.code;
  const minutes = s.logs.filter(log => log.date === s.today).reduce((sum, log) => sum + log.actualMinutes, 0);
  return <form className="workflow" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reports = relevant.flatMap((session): Report[] => {
      const outcome = outcomes[session.id] || (!checkIn ? 'progress' : '');
      if (!outcome) return [];
      const skipped = outcome === 'skipped';
      const generalAssessment = String(form.get('assessment:' + session.id) || '');
      const linked = generalAssessment ? deadlines.find(a => a.id === generalAssessment) : undefined;
      return [{ sessionId: session.id, status: skipped ? 'missed' : 'completed', outcome,
        ...(linked ? { courseId: linked.courseId, assessmentId: linked.id } : {}),
        ...(form.get('pages:'+session.id) && {pagesRead:Number(form.get('pages:'+session.id))}),
        ...(form.get('remaining:'+session.id) && {remainingMinutes:Number(form.get('remaining:'+session.id))}),
        actualMinutes: skipped ? 0 : Number(form.get(session.id)) }];
    });
    if (!checkIn && !reports.length) return;
    const confidence = Object.fromEntries(s.courses.flatMap(course => {
      const value = form.get('confidence:' + course.id);
      return value ? [[course.id, Number(value)]] : [];
    }));
    setPending(true);
    try {
      if (checkIn) {
        const result = await save(() => services.submitCheckIn({date:s.today,reports,confidence,note:String(form.get('note') || '')}), 'Check-in saved.');
        done(result.proposal.status === 'pending');
      } else if (independent) {
        const {actualMinutes,pagesRead,remainingMinutes,outcome}=reports[0];
        if (!outcome || outcome==='skipped') return;
        await save(()=>services.reportAssessmentWork({assessmentId:independent.id,sourceRevision:s.revision,actualMinutes,pagesRead,remainingMinutes,outcome}),'Independent study reported.');
        done();
      } else {
        await save(() => services.logStudySession(reports[0]), 'Study reported.');
        done();
      }
    } catch {} finally { setPending(false); }
  }}>
    {checkIn ? <p>{minutes} min reported today · {today.length} sessions to report</p> : !initialSession && (sessions.length>0 || deadlines.length>0) &&
      <label>Study to report<select required value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose study</option>
        {sessions.map(session => <option value={session.id} key={session.id}>
          {monthDay(session.date)} · {courseCode(session.courseId)} {session.title} · {session.durationMinutes} min
        </option>)}
        <optgroup label="Work outside a planned session">{deadlines.filter(a=>a.gradePercent===null)
          .sort((a,b)=>Number(a.dueDate<s.today)-Number(b.dueDate<s.today) || a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title))
          .map(a=><option key={a.id} value={'assessment:'+a.id}>{courseCode(a.courseId)} · {a.title} · {monthDay(a.dueDate)}</option>)}</optgroup>
      </select></label>}
    {!(checkIn ? today : sessions).length && (checkIn || !deadlines.some(a=>a.gradePercent===null)) && <p>No sessions to report {checkIn ? 'today.' : 'yet.'}</p>}
    {relevant.map(session => {
      const result = outcomes[session.id] || (!checkIn ? 'progress' : '');
      const work=deadlines.find(a=>a.id===session.assessmentId);
      const reading=!!work && workloadCategory(work)==='reading';
      return <fieldset key={session.id}>
        <legend>{[courseCode(session.courseId), session.title].filter(Boolean).join(' · ')}</legend>
        {'blockKind' in session && session.blockKind === 'general' && deadlines.some(a => a.gradePercent === null) && (
          <label>What did you work on? (optional)
            <select name={'assessment:' + session.id} defaultValue="">
              <option value="">General study</option>
              {deadlines.filter(a => a.gradePercent === null).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(a => (
                <option key={a.id} value={a.id}>{courseCode(a.courseId)} · {a.title} ({monthDay(a.dueDate)})</option>
              ))}
            </select>
          </label>
        )}
        <label>Result<select value={result} onChange={event =>
          setOutcomes({ ...outcomes, [session.id]: event.target.value as StudyOutcome | '' })}>
          {checkIn && <option value="">Leave unreported</option>}
          {Object.entries(studyOutcomeLabels).filter(([key])=>!independent || key!=='skipped').map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        {result && result !== 'skipped' && <label>Time studied (minutes)<input required name={session.id} type="number" min={independent?1:0} max={10080} defaultValue={session.durationMinutes}/></label>}
        {result && result!=='skipped' && reading && <label>Pages read (optional)<input type="number" min={1} max={10000} name={'pages:'+session.id}/></label>}
        {work && (result==='progress'||result==='struggling') && <label>Minutes still needed (optional)<input type="number" min={1} max={10080} name={'remaining:'+session.id}/></label>}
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
    <button disabled={pending || (!checkIn && !active && !independent)}>{pending ? 'Saving…' : checkIn ? 'Save check-in' : 'Save study report'}</button>
  </form>;
}
