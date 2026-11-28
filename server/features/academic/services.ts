// Developer B owns this file. Replace fixture algorithms without changing shared signatures.
import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { ScheduleChangeProposal, StudentContext } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';

export function preview(state: StudentContext, reason: string): ScheduleChangeProposal {
  // Deliberate mock: redistribute the first future flexible allocation by one day.
  const session = state.sessions.find(s => s.status === 'planned' && s.date > state.today && s.mode === 'flexible');
  const nextDate = session ? new Date(`${session.date}T12:00:00Z`) : null;
  nextDate?.setUTCDate(nextDate.getUTCDate()+1);
  const date = nextDate?.toISOString().slice(0,10);
  const proposal: ScheduleChangeProposal = { id: randomUUID(), sourceRevision: state.revision+1, reason, severity: 'major', status: 'pending', unscheduledMinutes: 0,
    changes: session && date && date <= state.profile.semesterEnd ? [{ id: randomUUID(), sessionId: session.id, before: structuredClone(session), after: { ...session, date }, reason }] : [] };
  state.proposals.push(proposal);
  return proposal;
}
export function apply(state: StudentContext, proposalId: string, approved: boolean): ScheduleChangeProposal {
  const proposal = requireRecord(state.proposals.find(p => p.id === proposalId), 'Proposal');
  if (proposal.status === 'applied') return proposal;
  if (proposal.sourceRevision !== state.revision) throw new ServiceError('STALE_PROPOSAL', 'State changed. Preview a fresh proposal.');
  if (proposal.severity === 'major' && !approved) throw new ServiceError('APPROVAL_REQUIRED', 'Approve this major change first.');
  for (const change of proposal.changes) {
    const current = requireRecord(state.sessions.find(s => s.id === change.sessionId), 'Session');
    if (current.status !== 'planned' || current.date < state.today) throw new ServiceError('HISTORY_PROTECTED', 'Completed and past sessions cannot be changed.');
    if (change.after) Object.assign(current, change.after);
  }
  proposal.status = 'applied';
  return proposal;
}
export function academicServices(store: Store): Pick<ApplicationServices, 'importSyllabus' | 'generateSemesterPlan' | 'getSchedule' | 'recordGrade' | 'updateAcademicGoal' | 'previewScheduleChanges' | 'applyScheduleChanges' | 'getAcademicProgress'> {
  return {
    async importSyllabus(input) {
      const state = store.read();
      if(!state.courses.length)throw new ServiceError('NOT_FOUND','Add a course before using the syllabus extraction fixture.');
      return { course: state.courses[0], assessments: state.assessments.filter(a => a.courseId === state.courses[0].id), source: 'mock', warnings: [`Fixture preview only. ${input.filename} has not been extracted or saved.`] };
    },
    generateSemesterPlan: ({ start, end }) => store.mutate(state => {
      const proposal = preview(state, `Mock semester preview ${start} to ${end}`);
      // The fixture only illustrates the proposal contract; B supplies full generation.
      return proposal;
    }),
    async getSchedule({ start, end }) {
      const state = store.read();
      return { sessions: state.sessions.filter(s => s.date >= start && s.date <= end), assessments: state.assessments.filter(a => a.dueDate >= start && a.dueDate <= end), commitments: state.commitments.filter(c => c.start.slice(0,10) <= end && c.end.slice(0,10) >= start) };
    },
    recordGrade: ({ assessmentId, gradePercent }) => store.mutate(state => {
      const assessment = requireRecord(state.assessments.find(a => a.id === assessmentId), 'Assessment');
      assessment.gradePercent = gradePercent;
      const graded = state.assessments.filter(a => a.courseId === assessment.courseId && a.gradePercent !== null);
      const weight = graded.reduce((n,a) => n+a.weightPercent,0);
      requireRecord(state.courses.find(c => c.id === assessment.courseId), 'Course').currentGrade = weight ? Math.round(graded.reduce((n,a) => n+a.gradePercent!*a.weightPercent,0)/weight) : 0;
      return assessment;
    }),
    updateAcademicGoal: ({ goalId, targetGrade, weeklyMinutes }) => store.mutate(state => {
      const goal = requireRecord(state.goals.find(g => g.id === goalId), 'Goal');
      Object.assign(goal, { targetGrade, weeklyMinutes });
      requireRecord(state.courses.find(c => c.id === goal.courseId), 'Course').targetGrade = targetGrade;
      return goal;
    }),
    previewScheduleChanges: ({ reason }) => store.mutate(state => preview(state, reason)),
    applyScheduleChanges: ({ proposalId, approved }) => store.mutate(state => apply(state, proposalId, approved)),
    async getAcademicProgress() {
      const state = store.read();
      return { completedMinutes: state.logs.reduce((n,l) => n+l.actualMinutes,0), plannedMinutes: state.sessions.filter(s => s.status === 'planned').reduce((n,s) => n+s.durationMinutes,0), completedSessions: state.sessions.filter(s => s.status === 'completed').length, averageGrade: Math.round(state.courses.reduce((n,c) => n+c.currentGrade,0)/Math.max(1,state.courses.length)) };
    }
  };
}
