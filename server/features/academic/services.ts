// Developer B owns this file. Replace fixture algorithms without changing shared signatures.
import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { ScheduleChangeProposal, StudentContext, StudySession, ScheduleChange } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';

import { allocate, validateSchedule } from './engine';

function minor(changes: ScheduleChange[], today: string): boolean {
  if (!changes.length) return true;
  if (changes.length !== 1) return false;
  const {before:a, after:b}=changes[0];
  if (!a || !b || a.mode!=='timed' || b.mode!=='timed' || a.date<=today || a.date!==b.date) return false;
  const shift=Math.abs(Date.parse(a.start)-Date.parse(b.start));
  const {start:as,end:ae,...restA}=a, {start:bs,end:be,...restB}=b;
  return shift<=30*60000 && Date.parse(a.end)-Date.parse(a.start)===Date.parse(b.end)-Date.parse(b.start) && JSON.stringify(restA)===JSON.stringify(restB);
}
function propose(state: StudentContext, reason: string, start: string, end: string): ScheduleChangeProposal {
  const result=allocate(state,start,end);
  const changes: ScheduleChange[]=[];
  const next=new Map(result.sessions.map(s=>[s.id,s]));
  for(const before of state.sessions) {
    const after=next.get(before.id) || null;
    if(JSON.stringify(before)!==JSON.stringify(after)) changes.push({id:randomUUID(),sessionId:before.id,before:structuredClone(before),after:after?structuredClone(after):null,reason});
    next.delete(before.id);
  }
  for(const after of next.values()) changes.push({id:randomUUID(),sessionId:after.id,before:null,after:structuredClone(after),reason});
  const proposal: ScheduleChangeProposal={id:randomUUID(),sourceRevision:state.revision+1,reason,changes,severity:minor(changes,state.today)?'minor':'major',status:'pending',unscheduledMinutes:result.unscheduledMinutes};
  state.proposals.push(proposal);
  return proposal;
}
export function preview(state: StudentContext, reason: string): ScheduleChangeProposal {
  return propose(state,reason,state.today,state.profile.semesterEnd);
}
export function apply(state: StudentContext, proposalId: string, approved: boolean): ScheduleChangeProposal {
  const proposal=requireRecord(state.proposals.find(p=>p.id===proposalId),'Proposal');
  if(proposal.status==='applied') return proposal;
  if(proposal.sourceRevision!==state.revision) throw new ServiceError('STALE_PROPOSAL','State changed. Preview a fresh proposal.');
  if((proposal.severity==='major' || !minor(proposal.changes,state.today)) && !approved) throw new ServiceError('APPROVAL_REQUIRED','Approve this major change first.');
  const sessions=new Map(state.sessions.map(s=>[s.id,structuredClone(s)]));
  const dates=new Set<string>(), changed=new Set<string>();
  for(const change of proposal.changes) {
    if(changed.has(change.sessionId)) throw new ServiceError('INVALID_INPUT','A proposal changes a session more than once.');
    changed.add(change.sessionId);
    const current=sessions.get(change.sessionId);
    if(current && (current.status!=='planned' || current.date<state.today)) throw new ServiceError('HISTORY_PROTECTED','Completed and past sessions cannot be changed.');
    if(JSON.stringify(current || null)!==JSON.stringify(change.before)) throw new ServiceError('STALE_PROPOSAL','Session changed. Preview a fresh proposal.');
    if(change.after) {
      if(change.after.id!==change.sessionId || change.after.status!=='planned' || change.after.date<state.today) throw new ServiceError('HISTORY_PROTECTED','Only current or future planned sessions can be allocated.');
      sessions.set(change.sessionId,structuredClone(change.after)); dates.add(change.after.date);
    } else sessions.delete(change.sessionId);
    if(current) dates.add(current.date);
  }
  const result=[...sessions.values()];
  validateSchedule(state,result,dates);
  state.sessions=result;
  proposal.status='applied';
  return proposal;
}export function academicServices(store: Store): Pick<ApplicationServices, 'importSyllabus' | 'generateSemesterPlan' | 'getSchedule' | 'recordGrade' | 'updateAcademicGoal' | 'previewScheduleChanges' | 'applyScheduleChanges' | 'getAcademicProgress'> {
  return {
    async importSyllabus(input) {
      const state = store.read();
      if(!state.courses.length)throw new ServiceError('NOT_FOUND','Add a course before using the syllabus extraction fixture.');
      return { course: state.courses[0], assessments: state.assessments.filter(a => a.courseId === state.courses[0].id), source: 'mock', warnings: [`Fixture preview only. ${input.filename} has not been extracted or saved.`] };
    },
    generateSemesterPlan: ({ start, end }) => store.mutate(state => {
      const proposal = propose(state, `Semester plan ${start} to ${end}`, start, end);
      // Uses the same allocator and proposal/approval path as adaptive previews.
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
