import { useQuery } from '@tanstack/react-query';
import { services } from '../../api';
import type { EventCategory, StudentContext } from '../../../shared/types';
import { CommitmentActions, PlanActions } from './PlanningActions';
import { ProposalReview } from './ProposalReview';
import { StudyReport } from './StudyReport';

export type CommandView = 'overview' | 'log' | 'check-in' | 'grades' | 'goals' | 'time-off' | 'commitments' | 'plan' | 'review';
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function CommandCentre({ s, busy, save, view, navigate, openEditor, finishCheckIn, eventStart }: {
  s: StudentContext;
  busy: boolean;
  save: (work: () => Promise<unknown>) => Promise<void>;
  view: CommandView;
  navigate: (view: CommandView) => void;
  openEditor: (panel: 'courses' | 'settings' | 'import') => void;
  finishCheckIn: () => void;
  eventStart?:{date?:string;category?:EventCategory;repeat?:boolean};
}) {
  const briefing = useQuery({
    queryKey: ['briefing', s.semester.id, s.revision, s.today],
    queryFn: () => services.getDailyBriefing({ date: s.today }),
    enabled: view === 'overview'
  });
  const proposal = s.proposals.at(-1)?.status === 'pending' ? s.proposals.at(-1) : undefined;
  const awaitingGrade = s.assessments.filter(a => a.gradePercent === null && a.dueDate <= s.today);
  const unreported = s.sessions.filter(session => session.date < s.today && session.status === 'planned');
  const missed = s.sessions.filter(session => session.date <= s.today && session.status === 'missed');
  const ahead = s.sessions.some(session => session.date > s.today && session.status === 'planned');
  const review = () => navigate('review');
  const apply = (work: () => Promise<unknown>) => void save(work).catch(() => {});
  return <div className="command-centre">
    {view !== 'overview' && <button className="text-button" onClick={() => navigate('overview')}>← All actions</button>}
    {view === 'overview' && <>
      <section className="card command-briefing">
        <div className="section-heading"><h3>Morning briefing</h3><time dateTime={s.today}>{s.today}</time></div>
        {briefing.isPending && <p role="status">Loading briefing…</p>}
        {briefing.isError && <p role="alert">{briefing.error.message} <button className="text-button" onClick={() => void briefing.refetch()}>Retry</button></p>}
        {briefing.data && <>
          <div className="command-stats"><span><strong>{briefing.data.plannedMinutes}</strong> min planned</span><span><strong>{briefing.data.completedMinutes}</strong> min logged</span></div>
          <p>{briefing.data.text}</p>
        </>}
        <div className="command-actions">
          {unreported.length > 0 && <button onClick={() => navigate('log')}>Report {unreported.length} past {unreported.length === 1 ? 'session' : 'sessions'}</button>}
          {missed.length > 0 && <button className="secondary" onClick={() => navigate('plan')}>Review catch-up</button>}
          {awaitingGrade.length > 0 && <button className="secondary" onClick={() => navigate('grades')}>{awaitingGrade.length} awaiting grades</button>}
          {proposal && <button className="secondary" onClick={review}>Review schedule changes</button>}
        </div>
      </section>
      <div className="command-groups">
        <section className="card"><h3>Study and check in</h3><div className="command-actions">
          <button className="secondary" onClick={() => navigate('log')}>Log study</button>
          <button className="secondary" onClick={() => navigate('check-in')}>Evening check-in</button>
          <button className="secondary" onClick={() => navigate('plan')}>{ahead ? 'Work ahead or adjust plan' : 'Adjust study plan'}</button>
        </div></section>
        <section className="card"><h3>Time and availability</h3><div className="command-actions">
          <button className="secondary" onClick={() => navigate('time-off')}>Book time off</button>
          <button className="secondary" onClick={() => navigate('commitments')}>Add or edit an event</button>
          <button className="secondary" onClick={() => openEditor('settings')}>Edit availability</button>
        </div></section>
        <section className="card"><h3>Courses and goals</h3><div className="command-actions">
          <button className="secondary" onClick={() => navigate('goals')}>Study targets</button>
          <button className="secondary" onClick={() => navigate('grades')}>Record grades</button>
          <button className="secondary" onClick={() => openEditor('courses')}>Courses & assignments</button>
          <button className="secondary" onClick={() => openEditor('import')}>Import syllabus</button>
        </div></section>
      </div>
    </>}
    {(view === 'log' || view === 'check-in') && <StudyReport key={view + s.today} s={s} checkIn={view === 'check-in'} save={save}
      done={() => { if (view === 'check-in') finishCheckIn(); review(); }}/>}
    {(view === 'time-off' || view === 'commitments') && <CommitmentActions key={view} s={s} busy={busy} save={save} timeOff={view === 'time-off'} preferredDate={eventStart?.date} initialCategory={eventStart?.category} repeatInitially={eventStart?.repeat} review={review}/>}
    {view === 'plan' && <PlanActions s={s} busy={busy} save={save} review={review}/>}
    {view === 'review' && (proposal ? <ProposalReview proposal={proposal} s={s} busy={busy}
      discard={() => apply(() => services.discardScheduleProposal({ proposalId: proposal.id }))}
      approve={() => apply(() => services.applyScheduleChanges({ proposalId: proposal.id, approved: true }))}
      refresh={() => apply(() => services.refreshScheduleProposal({ proposalId: proposal.id }))}/>
      : <section className="card"><h3>No pending schedule changes</h3><p>Open Study plan to preview another adjustment.</p></section>)}
    {view === 'grades' && <section className="card workflow">
      <h3>Record grades</h3>
      {awaitingGrade.length > 0 && <p>{awaitingGrade.length} assessments due or past due are awaiting a grade.</p>}
      {s.assessments.length ? <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        apply(() => services.recordGrade({ assessmentId: String(form.get('assessment')), gradePercent: Number(form.get('grade')) }));
      }}>
        <label>Assessment<select name="assessment" required defaultValue="">
          <option value="">Choose an assessment</option>
          {[...s.assessments].sort((a, b) => Number(!awaitingGrade.includes(a)) - Number(!awaitingGrade.includes(b)) || a.dueDate.localeCompare(b.dueDate))
            .map(a => <option key={a.id} value={a.id}>{s.courses.find(c => c.id === a.courseId)?.code} · {a.title} · {a.gradePercent === null ? a.dueDate : a.gradePercent + '%'}</option>)}
        </select></label>
        <label>Grade (%)<input name="grade" type="number" min={0} max={100} step="any" required/></label>
        <button disabled={busy}>Save grade</button>
      </form> : <p>Add an assessment before recording a grade.</p>}
    </section>}
    {view === 'goals' && <section className="card workflow">
      <h3>Course study targets</h3>
      {!s.goals.length && <p>Add a course to set a study target.</p>}
      {s.goals.map(goal => <details key={goal.id}>
        <summary>{s.courses.find(c => c.id === goal.courseId)?.code} · {goal.weeklyMinutes} min/week · {goal.targetGrade}% target</summary>
        <form key={JSON.stringify(goal)} onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const allowed = form.getAll('day').map(Number);
          apply(() => services.updateAcademicGoal({ goalId: goal.id, targetGrade: Number(form.get('target')),
            weeklyMinutes: Number(form.get('minutes')), studyWeekdays: allowed.length === 7 ? null : allowed }));
        }}>
          <div className="form-grid">
            <label>Target grade (%)<input name="target" type="number" min={0} max={100} step="any" defaultValue={goal.targetGrade} required/></label>
            <label>Weekly minutes<input name="minutes" type="number" min={0} max={10080} defaultValue={goal.weeklyMinutes} required/></label>
          </div>
          <fieldset><legend>Allowed study days</legend><div className="command-actions">{days.map((day, index) =>
            <label key={day}><input type="checkbox" name="day" value={index + 1} defaultChecked={!goal.studyWeekdays || goal.studyWeekdays.includes(index + 1)}/> {day}</label>)}</div></fieldset>
          <button disabled={busy}>Save study target</button>
        </form>
      </details>)}
    </section>}
  </div>;
}
