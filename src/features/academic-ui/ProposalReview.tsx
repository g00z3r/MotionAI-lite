import { displayCourseCode } from '../../../shared/courseIdentity';
import { localParts } from '../../../shared/calendarTime';
import type { ScheduleChangeProposal, StudentContext, StudySession } from '../../../shared/types';
import { dateInput, dateTime, monthDay } from './workspaceDates';
import { importantShortfalls } from '../../../shared/studyWorkload';
import { academicDeadlines } from '../../../shared/academicCalendar';

export function localTime(value: string, timezone: string) {
  return dateTime(value, timezone);
}

function reasonLabel(reason: string) {
  if (reason.startsWith('Evening check-in:')) return 'Your check-in changed the study time remaining.';
  if (reason.startsWith('Study reported:')) return 'Your study report changed the time remaining.';
  if (reason.startsWith('Academic recurrence changed:')) return 'Your class timetable changed.';
  if (reason.startsWith('Academic activity saved:')) return 'You updated a class or course activity.';
  if (reason.startsWith('Reviewed syllabus saved:')) return 'Your syllabus added dates to the calendar.';
  if (reason.startsWith('Academic goal updated:')) return 'You updated a study target.';
  if (/^(?:Generate semester plan|Initial semester plan)/i.test(reason)) return 'Study plan for this semester.';
  return reason;
}

export function ProposalReview({ proposal, s, busy, approve, refresh, discard, undoMove }: {
  proposal: ScheduleChangeProposal; s: StudentContext; busy: boolean; approve?: () => void;
  refresh?: () => void; discard?: () => void; undoMove?: (id: string, destination: string) => void;
}) {
  const stale = proposal.sourceRevision !== s.revision;
  const change = proposal.commitmentChange;
  const zone = s.profile.timezone;
  const describe = (session: StudySession | null) => {
    if (!session) return '—';
    const when = session.mode === 'timed' ? localTime(session.start, zone) : monthDay(session.date) + ' · flexible';
    return when + ' · ' + session.durationMinutes + ' min';
  };
  const explicitMove = !change && proposal.intent?.moves?.length === 1
    ? proposal.changes.find(item => item.sessionId === proposal.intent?.moves?.[0].sessionId) : undefined;
  const liveSession = explicitMove && s.sessions.find(item => item.id === explicitMove.sessionId);
  const previous = explicitMove?.before;
  const after = explicitMove?.after;
  const canUndo = proposal.status === 'applied' && undoMove && previous?.mode === 'timed' && after?.mode === 'timed' &&
    liveSession?.mode === 'timed' && liveSession.status === 'planned' && liveSession.start === after.start && liveSession.end === after.end &&
    previous.date >= s.today && liveSession.date >= s.today;
  const firstDay = change && change.kind !== 'remove' ? localParts(Date.parse(change.start), zone).date : undefined;
  const lastDay = change && change.kind !== 'remove' ? localParts(Date.parse(change.end) - 1, zone).date : undefined;
  const added = proposal.changes.filter(item => !item.before).length;
  const removed = proposal.changes.filter(item => !item.after).length;
  let moved=0, shortened=0, lengthened=0, updated=0;
  for(const {before,after} of proposal.changes){
    if(!before||!after)continue;
    if(before.date!==after.date||before.mode!==after.mode||
      before.mode==='timed'&&after.mode==='timed'&&Date.parse(before.start)!==Date.parse(after.start))moved++;
    else if(before.durationMinutes>after.durationMinutes)shortened++;
    else if(before.durationMinutes<after.durationMinutes)lengthened++;
    else updated++;
  }
  const quantity=(n:number)=>`${n} study ${n===1?'session':'sessions'}`;
  const counts = [moved?`${quantity(moved)} ${moved===1?'moves':'move'}.`:'', added?`${quantity(added)} ${added===1?'is':'are'} added.`:'',
    removed?`${quantity(removed)} ${removed===1?'comes':'come'} off your calendar.`:'',
    shortened?`${quantity(shortened)} ${shortened===1?'gets':'get'} shorter.`:'',lengthened?`${quantity(lengthened)} ${lengthened===1?'gets':'get'} longer.`:'',
    updated?`${quantity(updated)} ${updated===1?'is':'are'} updated.`:''].filter(Boolean);
  const dates=[...new Set(proposal.changes.flatMap(item=>[item.before?.date,item.after?.date]).filter((date):date is string=>!!date))].sort();
  const deadlineById = new Map(academicDeadlines(s).map(row => [row.id, row]));
  const shortfalls = proposal.studyPlan
    ? (proposal.studyShortfalls ?? []).flatMap(item => {
      const assessment = deadlineById.get(item.assessmentId);
      return assessment ? [{ ...item, assessment }] : [];
    }).sort((a, b) => a.assessment.dueDate.localeCompare(b.assessment.dueDate) || b.minutes - a.minutes)
    : importantShortfalls(s, proposal.studyShortfalls ?? [], s.today);
  const rows = [...proposal.changes].sort((a, b) =>
    ((a.after || a.before)?.date ?? '').localeCompare((b.after || b.before)?.date ?? ''));
  return <section className="proposal-review" aria-label="Schedule preview">
    {!approve && proposal.status === 'pending' && <h3>What-if preview</h3>}
    {!change && <p>{reasonLabel(proposal.reason)}</p>}
    {proposal.studyPlan?.dayOff ? <p>Suggested study will stay off {monthDay(proposal.studyPlan.dayOff)}. Review any work that still needs time.</p>
      : proposal.studyPlan && proposal.range ? <p>{monthDay(proposal.range.start)} through {monthDay(proposal.range.end)}
        {proposal.studyPlan.preferences && ' · Applies your selected study hours and preferences'}</p> : null}
    {change && <div className="form-context">
      {change.kind === 'remove' ? <strong>Remove {s.commitments.find(item => item.id === change.id)?.title || 'event'}</strong> : <>
        <strong>{change.kind === 'edit' ? 'Update ' : 'Add '}{change.title}</strong>
        <p>{change.allDay ? 'All day · ' + monthDay(firstDay!) + (lastDay !== firstDay ? ' through ' + monthDay(lastDay!) : '')
          : localTime(change.start, zone) + ' to ' + localTime(change.end, zone)}</p>
      </>}
      {change.kind === 'add' && change.recurrence && <p>{(change.recurrence.intervalWeeks || 1) === 1 ? 'Repeats weekly' :
        'Repeats every ' + change.recurrence.intervalWeeks + ' weeks'} through {monthDay(change.recurrence.until)}.</p>}
    </div>}
    {explicitMove && <div className="form-context">
      <strong>{(explicitMove.after || explicitMove.before)?.title}</strong>
      <p>{describe(explicitMove.before)} → {describe(explicitMove.after)}</p>
    </div>}
    <div className="change-summary">
      <p><strong>{counts.length ? counts.join(' ') : 'Your study schedule is unaffected.'}</strong></p>
      {dates.length>0&&dates.length<=3&&<p>{dates.map(monthDay).join(', ')}</p>}
      {dates.length>3&&<p>{dates.length} days affected from {monthDay(dates[0])} through {monthDay(dates.at(-1)!)}.</p>}
      {!!proposal.releaseAssessments?.length&&(removed>0||shortened>0)&&<p>Your study report frees time on these days.</p>}
      {proposal.studyLimitException && <p>Your requested move makes a one-time exception to a study limit or break.</p>}
      {!!shortfalls.length && <details className="workspace-disclosure" open={proposal.studyPlan ? true : undefined}><summary>Study that needs more time</summary>
        <ul>{(proposal.studyPlan ? shortfalls : shortfalls.slice(0,5)).map(({assessment,minutes})=><li key={assessment.id}>{assessment.title} · {minutes} min still to fit · due {monthDay(assessment.dueDate)}</li>)}</ul>
      </details>}
    </div>
    {proposal.changes.length > 0 && <details className="workspace-disclosure" open={proposal.studyPlan ? true : undefined}>
      <summary>See session details</summary>
      <div className="proposal-table" role="region" aria-label="Study changes" tabIndex={0}><table>
        <thead><tr><th>Session</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{rows.map(item => {
          const session = (item.after || item.before)!;
          const course = s.courses.find(c => c.id === session.courseId);
          return <tr key={item.id}><th scope="row">{course && displayCourseCode(course.code, course.name) + ' · '}{session.title}</th>
            <td>{describe(item.before)}</td><td>{describe(item.after)}</td></tr>;
        })}</tbody>
      </table></div>
    </details>}
    {approve && stale && <p role="status">The calendar changed. Refresh this suggestion before applying it.</p>}
    <div className="form-actions">
      {approve && (stale ? <button disabled={busy} onClick={refresh}>Refresh suggestion</button>
        : <button disabled={busy} onClick={approve}>{busy ? 'Applying…' : proposal.studyPlan?.dayOff ? 'Confirm day off' : 'Apply changes'}</button>)}
      {discard && <button className="secondary" disabled={busy} onClick={discard}>{proposal.studyPlan ? 'Back' : 'Discard suggestion'}</button>}
      {canUndo && <button className="secondary" disabled={busy} onClick={() => undoMove(previous.id, dateInput(previous.start, zone))}>Review move back</button>}
    </div>
  </section>;
}
