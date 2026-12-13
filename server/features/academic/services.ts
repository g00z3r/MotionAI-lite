import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { CommitmentChange, ScheduleChangeProposal, StudentContext, StudySession, ScheduleChange } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';

import { allocate, validateSchedule } from './engine';
import { importSyllabus } from './syllabus';
import { changeCommitment, stageCommitment } from './commitments';
import { savePlanningAvailability } from './planning';
import { overlapsLocalDates } from '../../../shared/calendarTime';
import { academicDeadlines, academicOccurrences } from '../../../shared/academicCalendar';

function minor(changes: ScheduleChange[], today: string): boolean {
  if (!changes.length) return true;
  if (changes.length !== 1) return false;
  const {before:a, after:b}=changes[0];
  if (!a || !b || a.mode!=='timed' || b.mode!=='timed' || a.date<=today || a.date!==b.date) return false;
  const shift=Math.abs(Date.parse(a.start)-Date.parse(b.start));
  const {start:as,end:ae,...restA}=a, {start:bs,end:be,...restB}=b;
  return shift<=30*60000 && Date.parse(a.end)-Date.parse(a.start)===Date.parse(b.end)-Date.parse(b.start) && JSON.stringify(restA)===JSON.stringify(restB);
}
function propose(state: StudentContext, reason: string, start: string, end: string, intent?: import('../../../shared/types').ScheduleIntent): ScheduleChangeProposal {
  const result=allocate(state,start,end,intent);
  const changes: ScheduleChange[]=[];
  const next=new Map(result.sessions.map(s=>[s.id,s]));
  for(const before of state.sessions) {
    const after=next.get(before.id) || null;
    if(JSON.stringify(before)!==JSON.stringify(after)) changes.push({id:randomUUID(),sessionId:before.id,before:structuredClone(before),after:after?structuredClone(after):null,reason});
    next.delete(before.id);
  }
  for(const after of next.values()) changes.push({id:randomUUID(),sessionId:after.id,before:null,after:structuredClone(after),reason});
  const severity = !result.studyLimitException && minor(changes,state.today) ? 'minor' : 'major';
  const proposal: ScheduleChangeProposal={id:randomUUID(),sourceRevision:state.revision+1,reason,...(intent?{intent}:{}),changes,severity,status:'pending',unscheduledMinutes:result.unscheduledMinutes,studyShortfalls:result.studyShortfalls,
    ...(result.studyLimitException ? {studyLimitException:true} : {})};
  state.proposals.push(proposal);
  return proposal;
}
export function preview(state: StudentContext, reason: string, intent?: import('../../../shared/types').ScheduleIntent): ScheduleChangeProposal {
  if(intent?.excludeCourseDates?.some(item=>!state.courses.some(c=>c.id===item.courseId)))throw new ServiceError('NOT_FOUND','Course in schedule request not found.');
  return propose(state,reason,state.today,state.profile.semesterEnd,intent);
}
function previewCommitment(state: StudentContext, change: CommitmentChange): ScheduleChangeProposal {
  const draft = structuredClone(state);
  const reason = stageCommitment(draft, change);
  let intent: import('../../../shared/types').ScheduleIntent | undefined;
  if (change.kind === 'add' && change.workAhead) {
    if (!change.timeOff) throw new ServiceError('INVALID_INPUT', 'Work ahead is a time-off planning option.');
    const session = requireRecord(state.sessions.find(item => item.id === change.workAhead!.sessionId), 'Study session');
    const first = Date.parse(change.start), last = Date.parse(change.end);
    const zone = state.profile.timezone;
    const affected = session.mode === 'timed'
      ? Date.parse(session.start) < last && Date.parse(session.end) > first
      : overlapsLocalDates(change.start, change.end, session.date, session.date, zone);
    const end = Date.parse(change.workAhead.start) + session.durationMinutes * 60_000;
    if (!affected || end > first) {
      throw new ServiceError('INVALID_INPUT', 'Choose an affected session and a destination that finishes before time off begins.');
    }
    intent = { moves: [{ ...change.workAhead, end: new Date(end).toISOString() }] };
  }
  const proposal = preview(draft, reason, intent);
  proposal.commitmentChange = change;
  proposal.severity = 'major';
  state.proposals.push(proposal);
  return proposal;
}

function saveGoal(state:StudentContext,input:Parameters<ApplicationServices['updateAcademicGoal']>[0],adapt=true){
 const goal=requireRecord(state.goals.find(g=>g.id===input.goalId),'Goal');
 if(input.targetGrade!==undefined)goal.targetGrade=input.targetGrade;if(input.weeklyMinutes!==undefined)goal.weeklyMinutes=input.weeklyMinutes;
 if(input.studyWeekdays===null)delete goal.studyWeekdays;else if(input.studyWeekdays!==undefined)goal.studyWeekdays=[...input.studyWeekdays];
 requireRecord(state.courses.find(c=>c.id===goal.courseId),'Course').targetGrade=goal.targetGrade;
 if(adapt)previewAfterEdit(state,'Academic goal updated: reconcile future study allocations');
 return goal;
}
// Editing keeps its existing response; consumers discover the preview in context.
// Empty onboarding workspaces still use explicit initial generation.
export function previewAfterEdit(state: StudentContext, reason: string): void {
  if(state.sessions.length||state.proposals.some(p=>p.status==='applied')) settleDraftMinor(state,preview(state,reason));
}
function settleDraftMinor(state: StudentContext, proposal: ScheduleChangeProposal): ScheduleChangeProposal {
  if(proposal.severity==='minor') {
    // Preview and application share one Store transaction here.
    proposal.sourceRevision=state.revision;
    apply(state,proposal.id,false);
    proposal.sourceRevision=state.revision+1;
  }
  return proposal;
}
// Atomic helper for C: preview and apply only the existing minor/no-change policy.
export function adaptAfterCheckIn(state: StudentContext): ScheduleChangeProposal {
  const latest=state.checkIns.at(-1);
  const reports=state.logs.filter(l=>l.date===state.today);
  const reason=`Evening check-in: ${reports.reduce((n,l)=>n+l.actualMinutes,0)} minutes logged, ${reports.filter(l=>l.status==='missed').length} missed reports, ${Object.keys(latest?.confidence||{}).length} confidence updates`;
  return settleDraftMinor(state,preview(state,reason));
}
export function apply(state: StudentContext, proposalId: string, approved: boolean): ScheduleChangeProposal {
  const proposal=requireRecord(state.proposals.find(p=>p.id===proposalId),'Proposal');
  if(proposal.status==='applied') return proposal;
  if(proposal.status!=='pending') throw new ServiceError('STALE_PROPOSAL','This proposal was discarded. Create a new preview.');
  if(proposal.sourceRevision!==state.revision) throw new ServiceError('STALE_PROPOSAL','State changed. Preview a fresh proposal.');
  if((proposal.severity==='major' || !minor(proposal.changes,state.today)) && !approved) throw new ServiceError('APPROVAL_REQUIRED','Approve this major change first.');
  if (proposal.commitmentChange) stageCommitment(state, proposal.commitmentChange);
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
  if (state.legacyStudyPlan && (!proposal.range || (proposal.range.start<=state.today && proposal.range.end>=state.profile.semesterEnd))) {
    delete state.legacyStudyPlan;
  }
  proposal.status='applied';
  return proposal;
}export function academicServices(store: Store): Pick<ApplicationServices, 'importSyllabus' | 'generateSemesterPlan' | 'getSchedule' | 'previewCommitmentChange' | 'discardScheduleProposal' | 'refreshScheduleProposal' | 'recordGrade' | 'updateAcademicGoal' | 'previewScheduleChanges' | 'simulateScheduleChanges' | 'applyScheduleChanges' | 'getAcademicProgress'> {
  return {
    async importSyllabus(input) {
      return importSyllabus(input, store.read());
    },
    generateSemesterPlan: ({ start, end }) => store.mutate(state => {
      const proposal = propose(state, `Semester plan ${start} to ${end}`, start, end);
      proposal.range = { start, end };
      // Uses the same allocator and proposal/approval path as adaptive previews.
      return proposal;
    }),
    async getSchedule({ start, end }) {
      const state = store.read();
      return { sessions: state.sessions.filter(s => s.date >= start && s.date <= end), assessments: state.assessments.filter(a => a.dueDate >= start && a.dueDate <= end), commitments: state.commitments.filter(c => overlapsLocalDates(c.start,c.end,start,end,state.profile.timezone)), deadlines:academicDeadlines(state).filter(a=>a.dueDate>=start&&a.dueDate<=end), activities:academicOccurrences(state,start,end) };
    },
    recordGrade: ({ assessmentId, gradePercent }) => store.mutate(state => {
      const assessment = requireRecord(state.assessments.find(a => a.id === assessmentId), 'Assessment');
      assessment.gradePercent = gradePercent;
      const graded = state.assessments.filter(a => a.courseId === assessment.courseId && a.gradePercent !== null);
      const weight = graded.reduce((n,a) => n+a.weightPercent,0);
      const course=requireRecord(state.courses.find(c => c.id === assessment.courseId), 'Course');
      if(!course.details?.gradingMode||course.details.gradingMode==='weighted')course.currentGrade = weight ? Math.round(graded.reduce((n,a) => n+a.gradePercent!*a.weightPercent,0)/weight) : 0;
      previewAfterEdit(state,'Grade updated: reconsider course priority and future study demand');
      return assessment;
    }),
    updateAcademicGoal: input => store.mutate(state => saveGoal(state,input)),
    previewScheduleChanges: ({ reason, intent }) => store.mutate(state => preview(state, reason, intent)),
    async simulateScheduleChanges({ reason, intent,edits=[] }) {
      const draft=store.read();
      for(const edit of edits){if(edit.kind==='availability')savePlanningAvailability(draft,{availability:edit.availability},false);else if(edit.kind==='goalDays'){const goal=requireRecord(draft.goals.find(g=>g.id===edit.goalId),'Goal');saveGoal(draft,{goalId:goal.id,targetGrade:goal.targetGrade,weeklyMinutes:goal.weeklyMinutes,studyWeekdays:edit.days},false);}else changeCommitment(draft,edit,false);}
      return preview(draft, reason, intent);
    },
    previewCommitmentChange: change => store.mutate(state => previewCommitment(state, change)),
    discardScheduleProposal: ({ proposalId }) => store.mutate(state => {
      const proposal = requireRecord(state.proposals.find(p => p.id === proposalId && p.status === 'pending'), 'Pending proposal');
      proposal.status = 'discarded';
    }),
    refreshScheduleProposal: ({ proposalId }) => store.mutate(state => {
      const previous = requireRecord(state.proposals.find(p => p.id === proposalId && p.status === 'pending'), 'Pending proposal');
      if (previous.commitmentChange) return previewCommitment(state, previous.commitmentChange);
      if (!previous.intent && /^(?:postpone study on|move .+ into the freed slot|move .+ study to .* as capacity permits|protected .+ and moved flexible study sessions off)\b/i.test(previous.reason)) {
        throw new ServiceError('STALE_PROPOSAL', 'Enter the original scheduling request again to review it against current records.');
      }
      if (!previous.range) return preview(state, previous.reason, previous.intent);
      const { start, end } = previous.range;
      const proposal = propose(state, previous.reason, start, end, previous.intent);
      proposal.range = previous.range;
      return proposal;
    }),
    applyScheduleChanges: ({ proposalId, approved }) => store.mutate(state => apply(state, proposalId, approved)),
    async getAcademicProgress() {
      const state = store.read();
      const gradedCourses=state.courses.filter(c=>!c.details?.gradingMode||c.details.gradingMode==='weighted');
      const flexibleAssessments=(state.academicActivities||[]).filter(row=>row.aggregate&&row.flexible).map(row=>({id:row.id,completed:(row.completions||[]).length,required:row.flexible!.count,before:row.flexible!.milestone?.before,requiredBefore:row.flexible!.milestone?.count,completedBefore:row.flexible!.milestone?(row.completions||[]).filter(date=>date<row.flexible!.milestone!.before).length:undefined}));
      return { flexibleAssessments,completedMinutes: state.logs.reduce((n,l) => n+l.actualMinutes,0), plannedMinutes: state.sessions.filter(s => s.status === 'planned').reduce((n,s) => n+s.durationMinutes,0), completedSessions: state.sessions.filter(s => s.status === 'completed').length, averageGrade: Math.round(gradedCourses.reduce((n,c) => n+c.currentGrade,0)/Math.max(1,gradedCourses.length)) };
    }
  };
}
