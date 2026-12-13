import { localParts } from '../../../shared/calendarTime';
import type { ScheduleChangeProposal, StudentContext, StudySession } from '../../../shared/types';

export function localTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, dateStyle: 'medium', timeStyle: 'short'
  }).format(new Date(value));
}

export function ProposalReview({ proposal, s, busy, approve, refresh, discard }: {
  proposal: ScheduleChangeProposal;
  s: StudentContext;
  busy: boolean;
  approve?: () => void;
  refresh?: () => void;
  discard?: () => void;
}) {
  const stale = proposal.sourceRevision !== s.revision;
  const change = proposal.commitmentChange;
  const describe = (session: StudySession | null) => {
    if (!session) return '—';
    const when = session.mode === 'timed' ? localTime(session.start, s.profile.timezone) : session.date + ' · flexible';
    return when + ' · ' + session.durationMinutes + ' min';
  };
  return <section className="card proposal-review" aria-label="Schedule preview">
    <h3>{approve ? 'Schedule change review' : 'What-if preview'}</h3>
    <p>{proposal.reason}</p>
    {change?.kind==='add'&&change.recurrence&&<p>Repeats every {change.recurrence.intervalWeeks||1} week(s) through {change.recurrence.until}, at the same local time.</p>}
    {change && <p>{change.kind === 'remove' ? 'Remove ' + (s.commitments.find(c => c.id === change.id)?.title || 'commitment')
      : (change.kind === 'edit' ? 'Update ' : 'Add ') + change.title + ' · ' +
        (change.allDay ? 'All day · '+localParts(Date.parse(change.start),s.profile.timezone).date+' through '+localParts(Date.parse(change.end)-1,s.profile.timezone).date : localTime(change.start, s.profile.timezone) + ' to ' + localTime(change.end, s.profile.timezone))}</p>}
    <p>{proposal.changes.length} study changes · {proposal.unscheduledMinutes} min could not fit</p>
    {proposal.changes.length > 0 && <details open={proposal.changes.length <= 8}>
      <summary>Review all study changes</summary>
      <div className="proposal-table"><table>
        <thead><tr><th>Session</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{proposal.changes.map(item => {
          const session = (item.after || item.before)!;
          const course = s.courses.find(c => c.id === session.courseId);
          return <tr key={item.id}><th scope="row">{course?.code} {session.title}</th>
            <td>{describe(item.before)}</td><td>{describe(item.after)}</td></tr>;
        })}</tbody>
      </table></div>
    </details>}
    {approve && (stale
      ? <><p role="status">Academic records changed. Review a fresh preview before applying.</p><button disabled={busy} onClick={refresh}>Refresh preview</button></>
      : <button disabled={busy} onClick={approve}>{change ? 'Confirm change and apply plan' : 'Approve study changes'}</button>)}
    {discard && <button className="secondary" disabled={busy} onClick={discard}>Discard preview</button>}
  </section>;
}
