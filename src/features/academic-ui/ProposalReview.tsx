import { localParts } from '../../../shared/calendarTime';
import type { ScheduleChangeProposal, StudentContext, StudySession } from '../../../shared/types';
import { dateInput, monthDay } from './workspaceDates';

export function localTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function reasonLabel(reason: string) {
  if (reason.startsWith('Evening check-in:')) return 'Your check-in changed the study time remaining.';
  if (reason.startsWith('Study reported:')) return 'Your study report changed the time remaining.';
  if (reason.startsWith('Academic recurrence changed:')) return 'Your class timetable changed.';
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
  const moved = proposal.changes.length - added - removed;
  const counts = [moved && moved + ' rescheduled', added && added + ' added', removed && removed + ' removed'].filter(Boolean);
  return <section className="proposal-review" aria-label="Schedule preview">
    {!approve && proposal.status === 'pending' && <h3>What-if preview</h3>}
    {!change && <p>{reasonLabel(proposal.reason)}</p>}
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
      <p><strong>{counts.length ? counts.join(' · ') : 'No study sessions change'}</strong></p>
      {proposal.studyLimitException && <p>Your requested move makes a one-time exception to a study limit or break.</p>}
      {proposal.unscheduledMinutes > 0 && <p>{proposal.unscheduledMinutes} min of study do not fit in the current plan.</p>}
      {!!proposal.studyShortfalls?.length && <details className="workspace-disclosure"><summary>Assessments that may need more time</summary>
        <ul>{proposal.studyShortfalls.map(item=>{
          const assessment = s.assessments.find(a=>a.id===item.assessmentId);
          return assessment && <li key={item.assessmentId}>{assessment.title} · {item.minutes} min · due {monthDay(assessment.dueDate)}</li>;
        })}</ul>
        <p>Review the work that matters most, or ask your instructor what to prioritize.</p>
      </details>}
    </div>
    {proposal.changes.length > 0 && <details className="workspace-disclosure">
      <summary>See all {proposal.changes.length} study changes</summary>
      <div className="proposal-table" role="region" aria-label="Study changes" tabIndex={0}><table>
        <thead><tr><th>Session</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{proposal.changes.map(item => {
          const session = (item.after || item.before)!;
          const course = s.courses.find(c => c.id === session.courseId);
          return <tr key={item.id}><th scope="row">{course?.code} · {session.title}</th>
            <td>{describe(item.before)}</td><td>{describe(item.after)}</td></tr>;
        })}</tbody>
      </table></div>
    </details>}
    {approve && stale && <p role="status">The calendar changed. Refresh this suggestion before applying it.</p>}
    <div className="form-actions">
      {approve && (stale ? <button disabled={busy} onClick={refresh}>Refresh suggestion</button>
        : <button disabled={busy} onClick={approve}>{busy ? 'Applying…' : 'Apply changes'}</button>)}
      {discard && <button className="secondary" disabled={busy} onClick={discard}>Discard suggestion</button>}
      {canUndo && <button className="secondary" disabled={busy} onClick={() => undoMove(previous.id, dateInput(previous.start, zone))}>Review move back</button>}
    </div>
  </section>;
}
