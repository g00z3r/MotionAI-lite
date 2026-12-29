import { useState } from 'react';
import type { StudentContext, StudyOutcome, StudyReport as Report } from '../../../shared/types';
import { academicDeadlines } from '../../../shared/academicCalendar';
import { studyOutcomeLabels, workloadCategory } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import { monthDay } from './workspaceDates';

export function StudyReport({ s, checkIn, save, done, initialId, assessmentOnly }: {
  s: StudentContext; checkIn: boolean; save: Save; done: (needsReview?: boolean) => void; initialId?: string; assessmentOnly: boolean;
}) {
  const [selected, setSelected] = useState(initialId ? (assessmentOnly ? 'assessment:' + initialId : initialId) : '');
  const [outcomes, setOutcomes] = useState<Record<string, StudyOutcome | ''>>({});
  const [pending, setPending] = useState(false);
  const sessions = s.sessions.filter(session => session.date <= s.today && session.status === 'planned')
    .sort((a, b) => b.date.localeCompare(a.date));
  const today = sessions.filter(session => session.date === s.today);
  const active = assessmentOnly ? undefined : sessions.find(session => session.id === selected);
  const deadlines=academicDeadlines(s);
  const ungraded = deadlines.filter(item => item.gradePercent === null);
  const independent=!checkIn && !active ? ungraded.find(a=>'assessment:'+a.id===selected) : undefined;
  const relevant = checkIn ? today : active ? [active] : independent ? [{id:selected,courseId:independent.courseId,
    assessmentId:independent.id,title:independent.title,durationMinutes:undefined,purpose:undefined}] : [];
  const courseCode = (id: string) => s.courses.find(course => course.id === id)?.code;
  const minutes = s.logs.filter(log => log.date === s.today).reduce((sum, log) => sum + log.actualMinutes, 0);
  return <form className="workflow" onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const chosen = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') as StudyOutcome | null;
    const reports = relevant.flatMap((session): Report[] => {
      const outcome = checkIn ? outcomes[session.id] : chosen;
      if (!outcome) return [];
      const skipped = outcome === 'skipped';
      const generalAssessment = String(form.get('assessment:' + session.id) || '');
      const linked = generalAssessment ? deadlines.find(a => a.id === generalAssessment) : undefined;
      const minutesEntered = String(form.get(session.id) ?? '').trim();
      return [{ sessionId: session.id, status: skipped ? 'missed' : 'completed', outcome,
        ...(linked ? { courseId: linked.courseId, assessmentId: linked.id } : {}),
        ...(!skipped && form.get('pages:'+session.id) && {pagesRead:Number(form.get('pages:'+session.id))}),
        ...(!skipped && outcome !== 'finished' && form.get('remaining:'+session.id) && {remainingMinutes:Number(form.get('remaining:'+session.id))}),
        ...(!skipped && !minutesEntered && {timeNotReported:true}),
        actualMinutes: skipped ? 0 : Number(minutesEntered) }];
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
        const {actualMinutes,pagesRead,remainingMinutes,outcome,timeNotReported}=reports[0];
        if (!outcome || outcome==='skipped') return;
        await save(()=>services.reportAssessmentWork({assessmentId:independent.id,sourceRevision:s.revision,
          actualMinutes:timeNotReported ? undefined : actualMinutes,pagesRead,remainingMinutes,outcome}),'Progress saved.');
        done();
      } else {
        await save(() => services.logStudySession(reports[0]), 'Study saved.');
        done();
      }
    } catch {} finally { setPending(false); }
  }}>
    {checkIn ? <p>{minutes} min logged today · {today.length} study sessions</p> : !initialId && (assessmentOnly ? ungraded.length > 0 : sessions.length > 0 || ungraded.length > 0) &&
      <label>{assessmentOnly ? 'Assessment' : 'Study session'}<select required value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose {assessmentOnly ? 'an assessment' : 'a session'}</option>
        {!assessmentOnly && sessions.map(session => <option value={session.id} key={session.id}>
          {monthDay(session.date)} · {courseCode(session.courseId)} {session.title} · {session.durationMinutes} min
        </option>)}
        <optgroup label="Assessment work">{ungraded
          .sort((a,b)=>Number(a.dueDate<s.today)-Number(b.dueDate<s.today) || a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title))
          .map(a=><option key={a.id} value={'assessment:'+a.id}>{courseCode(a.courseId)} · {a.title} · {monthDay(a.dueDate)}</option>)}</optgroup>
      </select></label>}
    {assessmentOnly && !ungraded.length && <p>No assessments to update.</p>}
    {!assessmentOnly && !(checkIn ? today : sessions).length && (checkIn || !ungraded.length) && <p>No study sessions to log {checkIn ? 'today.' : 'yet.'}</p>}
    {relevant.map(session => {
      const result = outcomes[session.id] || '';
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
        {checkIn ? <label>Result<select value={result} onChange={event =>
          setOutcomes({ ...outcomes, [session.id]: event.target.value as StudyOutcome | '' })}>
          {checkIn && <option value="">Leave unreported</option>}
          {Object.entries(studyOutcomeLabels).filter(([key])=>!independent || key!=='skipped').map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label> : <div className="study-outcomes" role="group" aria-label="How did it go?">
          {([['progress', 'Made progress'], ['finished', 'Finished'], ['struggling', 'Got stuck'],
            ...(!independent ? [['skipped', 'Skipped']] : [])] as [StudyOutcome, string][]).map(([value, label]) =>
            <button key={value} type="submit" className="secondary" disabled={pending} value={value}>{label}</button>)}
        </div>}
        {checkIn && result && result !== 'skipped' && <label>Minutes spent<input required name={session.id} type="number" min={0} max={10080} defaultValue={session.durationMinutes}/></label>}
        {(!checkIn || work && result && result !== 'skipped') && <details className="event-options">
          <summary>{checkIn ? 'Add details' : 'Add time or details'}</summary>
          {!checkIn && <label>Minutes spent<input name={session.id} type="number" min={1} max={10080}/></label>}
          {reading && <label>Pages read (with minutes spent)<input type="number" min={1} max={10000} name={'pages:'+session.id}/></label>}
          {work && result !== 'finished' && <label>Minutes still needed<input type="number" min={1} max={10080} name={'remaining:'+session.id}/></label>}
        </details>}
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
    {checkIn && <button disabled={pending}>{pending ? 'Saving…' : 'Save check-in'}</button>}
  </form>;
}
