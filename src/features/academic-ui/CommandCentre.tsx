import { useState } from 'react';
import type { AcademicGoal, Assessment, StudentContext } from '../../../shared/types';
import { services } from '../../api';
import { CommitmentActions, PlanActions, MoveStudyForm, StudyBlockForm } from './PlanningActions';
import { WorkloadEditor } from './Workload';
import { ProposalReview } from './ProposalReview';
import { StudyReport } from './StudyReport';
import { StudyHoursForm } from './StudyHours';
import type { EventStart, StudyBlockStart } from './Planner';
import { monthDay } from './workspaceDates';

export type WorkflowView = 'progress' | 'log' | 'check-in' | 'grades' | 'time-off' | 'commitments' | 'plan' | 'review' | 'move' | 'workload' | 'study-block' | 'study-hours' | 'study-day-off';
export type Workflow = { view: WorkflowView; start?: EventStart; studyStart?: StudyBlockStart; id?: string; destination?: string };
export const workflowTitles: Record<WorkflowView, string> = {
  workload:'Assessment workload', progress: 'Update progress', log: 'Log a study session', 'check-in': 'Log multiple sessions', grades: 'Record a grade', 'time-off': 'Book time off',
  'study-hours': 'Study hours', 'study-day-off': 'Take a day off study',
  commitments: 'Add an event', plan: 'Study plan', review: 'Suggested changes', move: 'Study time', 'study-block': 'Add study block'
};
export type UndoAction = { label?: string; run: () => Promise<void> };
export type Save = <T>(work: () => Promise<T>, message?: string|(()=>string), undo?: UndoAction) => Promise<T>;
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function WorkflowContent({ s, busy, save, workflow, open, close, openSettings }: {
  s: StudentContext; busy: boolean; save: Save; workflow: Workflow; open: (workflow: Workflow) => void;
  close: () => void; openSettings?: () => void;
}) {
  const { view, start, id, destination } = workflow;
  const review = () => open({ view: 'review' });
  const proposal = id && view === 'review' ? s.proposals.find(item => item.id === id) : s.proposals.at(-1);
  const apply = (work: () => Promise<unknown>, message: string, done?: () => void) =>
    void save(work, message).then(done).catch(() => {});
  if (view === 'progress' || view === 'log' || view === 'check-in') return <StudyReport
    key={view + (id ?? '')} s={s} checkIn={view === 'check-in'} assessmentOnly={view === 'progress'}
    save={save} initialId={id} done={needsReview => { if (needsReview) review(); else close(); }}/>;
  if (view === 'study-hours') return <StudyHoursForm s={s} busy={busy} save={save} close={close} openSettings={openSettings}/>;
  if (view === 'time-off' || view === 'commitments') return <CommitmentActions
    s={s} busy={busy} save={save} timeOff={view === 'time-off'} start={start} review={review} close={close}/>;
  if (view === 'study-block') return <StudyBlockForm s={s} busy={busy} save={save} close={close} start={workflow.studyStart}/>;
  if (view === 'plan' || view === 'study-day-off') return <PlanActions key={view} s={s} busy={busy} save={save} review={review} close={close}
    openSettings={openSettings} dayOffOnly={view === 'study-day-off'}/>;
  if (view === 'move') return <MoveStudyForm s={s} busy={busy} save={save} review={review} close={close} id={id!} destination={destination}/>;
  if (view === 'workload' && id) return <WorkloadEditor key={id} s={s} id={id} save={save} close={close}/>;
  if (view === 'grades') return <GradeForm s={s} busy={busy} save={save} id={id} done={close}/>;
  if (!proposal || proposal.status === 'discarded') return <p className="empty-line">There are no suggested changes to review.</p>;
  return <ProposalReview proposal={proposal} s={s} busy={busy}
    undoMove={(id, destination) => open({ view: 'move', id, destination })}
    discard={proposal.status === 'pending' ? () => apply(() => services.discardScheduleProposal({ proposalId: proposal.id }), 'Suggestion discarded.', close) : undefined}
    approve={proposal.status === 'pending' ? () => apply(() => services.applyScheduleChanges({ proposalId: proposal.id, approved: true }), 'Calendar updated.', close) : undefined}
    refresh={() => apply(() => services.refreshScheduleProposal({ proposalId: proposal.id }), 'Suggestion refreshed.', review)}/>;
}

function GradeForm({ s, id, save, busy, done }: {
  s: StudentContext; id?: string; save: Save; busy: boolean; done: () => void;
}) {
  const [selected, setSelected] = useState(id || '');
  const assessment = s.assessments.find(a => a.id === selected);
  if (!s.assessments.length) return <p>Add an assessment in Courses to record a grade.</p>;
  return <form onSubmit={event => {
    event.preventDefault();
    if (!assessment) return;
    const data = new FormData(event.currentTarget);
    void save(() => services.recordGrade({ assessmentId: assessment.id, gradePercent: Number(data.get('grade')) }), 'Grade saved.').then(done).catch(() => {});
  }}>
    {id && assessment ? <div className="form-context"><strong>{assessment.title}</strong><p>{s.courses.find(c => c.id === assessment.courseId)?.code} · {assessment.weightPercent}% of course grade</p></div>
      : <label>Assessment<select required value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose an assessment</option>
        {[...s.assessments].sort((a, b) => Number(a.gradePercent !== null) - Number(b.gradePercent !== null) || a.dueDate.localeCompare(b.dueDate)).map(a =>
          <option key={a.id} value={a.id}>{s.courses.find(c => c.id === a.courseId)?.code} · {a.title} · {a.gradePercent === null ? monthDay(a.dueDate) : a.gradePercent + '%'}</option>)}
      </select></label>}
    {assessment && <label key={assessment.id}>Grade (%)<input name="grade" type="number" min={0} max={100} step="any" defaultValue={assessment.gradePercent ?? ''} required/></label>}
    <button disabled={busy || !assessment}>Save grade</button>
  </form>;
}

export function GradeButton({ assessment, open }: { assessment: Assessment; open: (id: string) => void }) {
  return <button className="secondary" onClick={() => open(assessment.id)}>{assessment.gradePercent === null ? 'Record grade' : 'Edit grade'}</button>;
}

export function StudyTarget({ goal, save, dirty }: { goal: AcademicGoal; save: Save; dirty: (value: boolean, owner: string) => unknown }) {
  const [pending, setPending] = useState(false);
  return <form key={JSON.stringify(goal)} id="goal-draft" className="edit-form" onChange={event => {
    const form=new FormData(event.currentTarget);
    const allowed=form.getAll('day').map(Number);
    const saved=[...(goal.studyWeekdays??[1,2,3,4,5,6,7])].sort((a,b)=>a-b);
    dirty(form.get('target')===''||form.get('minutes')===''||Number(form.get('target'))!==goal.targetGrade||
      Number(form.get('minutes'))!==goal.weeklyMinutes||allowed.join()!==saved.join(),'goal-draft');
  }} onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const allowed = form.getAll('day').map(Number);
    setPending(true);
    try {
      await save(() => services.updateAcademicGoal({ goalId: goal.id, targetGrade: Number(form.get('target')),
        weeklyMinutes: Number(form.get('minutes')), studyWeekdays: allowed.length === 7 ? null : allowed }), 'Study target saved.');
      dirty(false, 'goal-draft');
    } catch {} finally { setPending(false); }
  }}>
    <div className="form-grid">
      <label>Target grade (%)<input name="target" type="number" min={0} max={100} step="any" defaultValue={goal.targetGrade} required/></label>
      <label>Optional weekly review limit (minutes)<input name="minutes" type="number" min={0} max={10080} defaultValue={goal.weeklyMinutes} required/></label>
    </div>
    <fieldset><legend>Allowed study days for this course</legend><div className="day-pill-group">{weekdays.map((day, index) =>
      <label key={day} className="day-pill"><input type="checkbox" name="day" value={index + 1} defaultChecked={!goal.studyWeekdays || goal.studyWeekdays.includes(index + 1)}/><span aria-hidden="true">{day.slice(0, 3)}</span><span className="sr-only">{day}</span></label>)}</div></fieldset>
    <button disabled={pending}>Save study target</button>
  </form>;
}
