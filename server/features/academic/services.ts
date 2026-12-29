import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { CommitmentChange, ScheduleChangeProposal, StudentContext, StudySession, ScheduleChange, StudyReport, StudyPlanRequest } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';

import { addDays, allocate, validateSchedule } from './engine';
import { importSyllabus } from './syllabus';
import { changeCommitment, stageCommitment } from './commitments';
import { savePlanningAvailability } from './planning';
import { localParts, overlapsLocalDates } from '../../../shared/calendarTime';
import { academicDeadlines, academicOccurrences } from '../../../shared/academicCalendar';
import { workloadModel } from './workloadEstimate';
import { reservationCheck } from './workloadForecast';
import { evaluateCourseGrade } from '../../../shared/gradingEngine';
import { studyPlanSchema } from '../../core/validation';
import { resolveClock } from '../../../shared/clock';

const horizonEnd = (state: StudentContext) => {
  const through = addDays(state.today, 13);
  return state.semester.end < through ? state.semester.end : through;
};
const stagedStudyPlans = new Map<string, { semester: string; workspace: string; expires: number; proposal: ScheduleChangeProposal }>();
const extending = new Set<string>();

function stageStudyPlanInput(state: StudentContext, input: StudyPlanRequest) {
  if (input.dayOff) {
    if (input.dayOff < state.today || input.dayOff < state.semester.start || input.dayOff > horizonEnd(state)) {
      throw new ServiceError('INVALID_DATE', 'Choose a day within the next two weeks of this semester.');
    }
    state.studyDaysOff = [...new Set([...(state.studyDaysOff ?? []), input.dayOff])].sort();
  }
  if (input.preferences) {
    state.profile.studyPlanning = input.preferences.planning;
    savePlanningAvailability(state, { availability: input.preferences.availability }, false);
  }
}

function previewStudyPlan(store: Store, raw: StudyPlanRequest) {
  const input = studyPlanSchema.parse(raw);
  const draft = store.read();
  const through = horizonEnd(draft);
  stageStudyPlanInput(draft, input);
  const clock = resolveClock(draft.profile.timezone, draft.clock);
  const notBefore = clock.date === draft.today ? clock.nowMs : undefined;
  const proposal = propose(draft, input.reason, draft.today, through, undefined, input.dayOff ? { repairDates: [input.dayOff] } : {}, notBefore);
  proposal.sourceRevision = draft.revision;
  proposal.studyPlan = input;
  proposal.range = { start: draft.today, end: through };
  proposal.severity = 'major';
  const now = Date.now();
  for (const [id, row] of stagedStudyPlans) if (row.expires <= now) stagedStudyPlans.delete(id);
  if (stagedStudyPlans.size >= 60) stagedStudyPlans.delete(stagedStudyPlans.keys().next().value!);
  stagedStudyPlans.set(proposal.id, { semester: draft.semester.id, workspace: store.uploadDirectory, expires: now + 30 * 60_000, proposal });
  return proposal;
}

function automaticStudy(state: StudentContext) {
  const reserved = reservationCheck(state);
  const logged = new Set(state.logs.map(log => log.sessionId));
  return (session: StudySession) => session.mode === 'timed' && session.status === 'planned' &&
    session.date >= state.today && !reserved(session) && !session.userPlaced && !session.blockKind &&
    !session.seriesId && !logged.has(session.id);
}

function onlyAutomaticStudyChanges(state: StudentContext, changes: ScheduleChange[]): boolean {
  const suggestion = automaticStudy(state);
  return !state.legacyStudyPlan &&
    changes.every(({ before, after }) => (!before || suggestion(before)) && (!after || suggestion(after)));
}

function minor(changes: ScheduleChange[], state: StudentContext): boolean {
  if (!changes.length) return true;
  if (state.profile.studyPlanning?.availabilityConfirmed && state.profile.studyPlanning.mode === 'timed' &&
      onlyAutomaticStudyChanges(state, changes)) return true;
  const modes = new Set(changes.flatMap(({ before, after }) => [before?.mode, after?.mode].filter(Boolean)));
  if (
    state.profile.studyPlanning &&
    state.sessions.length > 0 &&
    modes.size <= 1 &&
    changes.every(({ before, after }) => (!before || !before.reserved) && (!after || !after.reserved))
  ) return true;
  const {today} = state;
  if (changes.length !== 1) return false;
  const {before:a, after:b}=changes[0];
  if (!a || !b || a.mode!=='timed' || b.mode!=='timed' || a.date<=today || a.date!==b.date) return false;
  const shift=Math.abs(Date.parse(a.start)-Date.parse(b.start));
  const {start:as,end:ae,...restA}=a, {start:bs,end:be,...restB}=b;
  return shift<=30*60000 && Date.parse(a.end)-Date.parse(a.start)===Date.parse(b.end)-Date.parse(b.start) && JSON.stringify(restA)===JSON.stringify(restB);
}
type Adjustment = Pick<ScheduleChangeProposal,'repairDates'|'releaseAssessments'>;

function retainRemainingStudy(state:StudentContext, assessmentIds:string[]) {
  const revised = new Map<string,StudySession|null>();
  const model=workloadModel(state);
  const isReserved = reservationCheck(state);
  const logged = new Set(state.logs.map(log => log.sessionId));
  for (const assessment of model.deadlines.filter(a=>assessmentIds.includes(a.id))) {
    let remaining = assessment.gradePercent!==null ? 0 : model.estimate(assessment).remaining;
    const future = state.sessions.filter(s=>s.assessmentId===assessment.id&&s.status==='planned'&&s.date>=state.today&&!logged.has(s.id))
      .sort((a,b)=>Number(isReserved(b))-Number(isReserved(a))||a.date.localeCompare(b.date)||(a.mode==='timed'?Date.parse(a.start):Infinity)-(b.mode==='timed'?Date.parse(b.start):Infinity));
    for (const session of future) {
      if (!remaining) { revised.set(session.id,null); continue; }
      if (remaining < session.durationMinutes) {
        const durationMinutes = Math.min(session.durationMinutes,Math.max(Math.min(15,state.profile.preferredSessionMinutes),remaining));
        if(durationMinutes!==session.durationMinutes) revised.set(session.id,session.mode==='timed'?
          {...session,durationMinutes,end:new Date(Date.parse(session.start)+durationMinutes*60_000).toISOString()}:{...session,durationMinutes});
      }
      remaining = Math.max(0,remaining-session.durationMinutes);
    }
  }
  return state.sessions.flatMap(session=>revised.has(session.id)?(revised.get(session.id)?[revised.get(session.id)!]:[]):[session]);
}

function dateExceedsCapacity(state: StudentContext, sessions: StudySession[], date: string): boolean {
  try { validateSchedule(state, sessions, new Set([date])); return false; }
  catch { return true; }
}

function propose(state: StudentContext, reason: string, start: string, end: string, intent?: import('../../../shared/types').ScheduleIntent, adjustment:Adjustment={}, notBefore?: number): ScheduleChangeProposal {
  const result = adjustment.releaseAssessments && adjustment.repairDates?.length ?
    allocate({...state,sessions:retainRemainingStudy(state,adjustment.releaseAssessments)},start,end,intent,new Set(adjustment.repairDates))
    : adjustment.releaseAssessments ? {
      sessions:retainRemainingStudy(state,adjustment.releaseAssessments),unscheduledMinutes:0,studyShortfalls:[],studyLimitException:false
    } : adjustment.repairDates?.length===0 ? {sessions:state.sessions,unscheduledMinutes:0,studyShortfalls:[],studyLimitException:false}
      : allocate(state,start,end,intent,adjustment.repairDates&&new Set(adjustment.repairDates),notBefore);
  const changes: ScheduleChange[]=[];
  const next=new Map(result.sessions.map(s=>[s.id,s]));
  for(const before of state.sessions) {
    const after=next.get(before.id) || null;
    if(JSON.stringify(before)!==JSON.stringify(after)) changes.push({id:randomUUID(),sessionId:before.id,before:structuredClone(before),after:after?structuredClone(after):null,reason});
    next.delete(before.id);
  }
  for(const after of next.values()) changes.push({id:randomUUID(),sessionId:after.id,before:null,after:structuredClone(after),reason});
  const meaningfulShortfall = !!state.profile.studyPlanning && changes.length > 0 && result.unscheduledMinutes > 0;
  const severity = !result.studyLimitException && !meaningfulShortfall && minor(changes,state) ? 'minor' : 'major';
  const reserved = reservationCheck(state);
  const protectsStudy = adjustment.releaseAssessments && changes.some(change => change.before &&
    (reserved(change.before) || change.before.userPlaced || change.before.blockKind || change.before.seriesId));
  const proposal: ScheduleChangeProposal={id:randomUUID(),sourceRevision:state.revision+1,reason,...(intent?{intent}:{}),...adjustment,changes,severity:protectsStudy?'major':severity,status:'pending',unscheduledMinutes:result.unscheduledMinutes,studyShortfalls:result.studyShortfalls,
    ...(result.studyLimitException ? {studyLimitException:true} : {})};
  state.proposals.push(proposal);
  return proposal;
}
export function preview(state: StudentContext, reason: string, intent?: import('../../../shared/types').ScheduleIntent): ScheduleChangeProposal {
  if (intent?.postpone && (intent.moves?.length || intent.excludeDates?.length || intent.excludeCourseDates?.length)) {
    throw new ServiceError('INVALID_INPUT','Postpone one recommendation at a time.');
  }
  if(intent?.excludeCourseDates?.some(item=>!state.courses.some(c=>c.id===item.courseId)))throw new ServiceError('NOT_FOUND','Course in schedule request not found.');
  const repairDates=intent?.postpone ? [intent.postpone.date] : intent?.moves?.length&&!intent.excludeDates?.length&&!intent.excludeCourseDates?.length
    ? [...new Set(intent.moves.map(move=>localParts(Date.parse(move.start),state.profile.timezone).date))] : undefined;
  return propose(state,reason,state.today,state.profile.semesterEnd,intent,repairDates?{repairDates}:{});
}
function previewCommitment(state: StudentContext, change: CommitmentChange, allowDirect = true): ScheduleChangeProposal {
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
  const dates = changedBlockDates(state,state.commitments,draft.commitments);
  const adjustment = intent ? {} : {repairDates:dates};
  const proposal = propose(draft, reason, state.today,state.semester.end,intent,adjustment);
  proposal.commitmentChange = change;
  const onlySuggestions = state.profile.studyPlanning?.availabilityConfirmed &&
    state.profile.studyPlanning.mode === 'timed' && onlyAutomaticStudyChanges(state, proposal.changes);
  const direct = allowDirect && change.kind!=='remove' && change.applyIfUnchanged && change.category!=='timeOff' &&
    !(change.kind==='add'&&change.timeOff) && (!proposal.changes.length || onlySuggestions);
  proposal.severity = direct ? 'minor' : 'major';
  state.proposals.push(proposal);
  return direct ? settleDraftMinor(state,proposal) : proposal;
}

export function changedBlockDates(state: StudentContext, before:{id:string;start:string;end:string}[], after:typeof before) {
  const dates = new Set<string>();
  const signature = (event: typeof before[number])=>`${event.id}:${Date.parse(event.start)}:${Date.parse(event.end)}`;
  const old = new Set(before.map(signature)), next = new Set(after.map(signature));
  for (const event of [...before.filter(b=>!next.has(signature(b))),...after.filter(b=>!old.has(signature(b)))]) {
    const first = localParts(Date.parse(event.start),state.profile.timezone).date;
    const last = localParts(Date.parse(event.end)-1,state.profile.timezone).date;
    for (let day=first<state.today?state.today:first;day<=last&&day<=state.semester.end;day=addDays(day,1)) dates.add(day);
  }
  return [...dates].sort();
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
export function previewAfterEdit(state: StudentContext, reason: string, adjustment: Adjustment = {}, requested = false): void {
  const settings = state.profile.studyPlanning;
  if (!requested && settings?.mode === 'on-request' && !adjustment.repairDates && !adjustment.releaseAssessments) return;
  const hasActivePlan = state.sessions.length > 0 || state.proposals.some(p => p.status === 'applied' && p.changes.length > 0);
  if (hasActivePlan) {
    const end = settings?.availabilityConfirmed && settings.mode === 'timed' && !adjustment.repairDates
      ? horizonEnd(state) : state.semester.end;
    settleDraftMinor(state, propose(state, reason, state.today, end, undefined, adjustment));
  } else if (settings?.availabilityConfirmed && settings.mode === 'timed' && state.availability.length) {
    syncStudySuggestions(state, reason);
  }
}

// Availability is permission to place tentative suggestions. Existing reservations
// and placements still go through the ordinary review policy.
export function syncStudySuggestions(state: StudentContext, reason: string) {
  const settings = state.profile.studyPlanning;
  const suggestion = automaticStudy(state);
  if (settings?.mode === 'on-request' || !state.availability.length) {
    if (!state.legacyStudyPlan) state.sessions = state.sessions.filter(session => !suggestion(session));
    return;
  }
  if (!settings?.availabilityConfirmed || settings.mode !== 'timed' || !state.courses.length) return;
  const through = horizonEnd(state);
  const proposal = propose(state, reason, state.today, through);
  if (!proposal.changes.length) {
    state.proposals.pop();
    state.studySuggestionsThrough = through;
    return;
  }
  if (!proposal.studyLimitException && onlyAutomaticStudyChanges(state, proposal.changes)) {
    proposal.severity = 'minor';
  } else {
    proposal.severity = 'major';
  }
  if (settleDraftMinor(state, proposal).status === 'applied') state.studySuggestionsThrough = through;
}
function settleDraftMinor(state: StudentContext, proposal: ScheduleChangeProposal): ScheduleChangeProposal {
  if (proposal.releaseAssessments?.length && !proposal.repairDates?.length) {
    const historic = new Set(state.logs.map(log => log.sessionId));
    const reserved = reservationCheck(state);
    const freed = proposal.changes.filter(({ before, after }) => before && !after &&
      !reserved(before) && !before.userPlaced && !before.blockKind && !before.seriesId && !historic.has(before.id));
    if (freed.length && proposal.severity === 'major' && freed.length < proposal.changes.length) {
      const ids = new Set(freed.map(change => change.sessionId));
      state.sessions = state.sessions.filter(session => !ids.has(session.id));
      proposal.changes = proposal.changes.filter(change => !ids.has(change.sessionId));
      state.proposals.splice(state.proposals.indexOf(proposal), 0, {
        ...proposal, id: randomUUID(), changes: freed, severity: 'minor', status: 'applied'
      });
    }
    if (freed.length && state.profile.studyPlanning?.mode === 'timed' && state.profile.studyPlanning.availabilityConfirmed &&
        !state.studySuggestionsThrough) state.studySuggestionsThrough = horizonEnd(state);
  }
  if(proposal.severity==='minor') {
    // Preview and application share one Store transaction here.
    proposal.sourceRevision=state.revision;
    apply(state,proposal.id,false);
    proposal.sourceRevision=state.revision+1;
  }
  return proposal;
}
// Atomic helper for C: preview and apply only the existing minor/no-change policy.
export function reportAdjustment(state: StudentContext, reports:StudyReport[], confidenceChanged=false): Adjustment {
  const onRequest = state.profile.studyPlanning?.mode === 'on-request';
  const finished = reports.filter(report => report.outcome === 'finished');
  if (finished.length && finished.length === reports.length) {
    const assessmentIds = [...new Set(finished.flatMap(report => {
      const id = state.sessions.find(session => session.id === report.sessionId)?.assessmentId;
      return id ? [id] : [];
    }))];
    const trimmed = assessmentIds.length ? retainRemainingStudy(state, assessmentIds) : state.sessions;
    const repairDates = dateExceedsCapacity(state, trimmed, state.today) ? [state.today] : [];
    return assessmentIds.length ? { releaseAssessments: assessmentIds, ...(repairDates.length && { repairDates }) } : { repairDates };
  }
  if (onRequest && !reports.some(report => report.outcome === 'finished' || report.outcome === 'progress')) {
    return dateExceedsCapacity(state, state.sessions, state.today) ? {repairDates:[state.today]} : {repairDates:[]};
  }
  // A report may change other work from the same source or category. Apply
  // the usual proposal policy only when another estimate actually changes.
  if (!onRequest && reports.some(r=>r.pagesRead || r.outcome==='finished')) {
    const submitted=new Set(reports.map(r=>r.sessionId));
    const sessions=state.sessions.filter(s=>submitted.has(s.id));
    const touched=new Set(sessions.map(s=>s.assessmentId));
    const courses=new Set(sessions.map(s=>s.courseId));
    const before=workloadModel({...state,logs:state.logs.filter(l=>!submitted.has(l.sessionId))});
    const after=workloadModel(state);
    const nextWeek=addDays(state.today,6);
    const planned=new Set(state.sessions.filter(s=>s.status==='planned' && s.date>=state.today).map(s=>s.assessmentId));
    if (after.deadlines.some(a=>{
      if (a.gradePercent!==null || a.dueDate<state.today || !courses.has(a.courseId) || touched.has(a.id)) return false;
      const estimate=after.estimate(a);
      return (estimate.opens<=nextWeek || planned.has(a.id)) && Math.abs(before.estimate(a).remaining-estimate.remaining)>=15;
    })) return {};
  }
  if (!onRequest && reports.some(report=>report.remainingMinutes!==undefined)) return {};
  if (!onRequest && (reports.some(report=>report.outcome!=='finished'&&report.outcome!=='progress') || (confidenceChanged&&!reports.length))) return {};
  const ids = [...new Set(reports.map(report=>state.sessions.find(s=>s.id===report.sessionId)?.assessmentId).filter((id):id is string=>!!id))];
  const trimmed = ids.length ? retainRemainingStudy(state, ids) : state.sessions;
  const overflow = dateExceedsCapacity(state, trimmed, state.today);
  if (overflow) return onRequest ? { ...(ids.length ? {releaseAssessments:ids} : {}), repairDates:[state.today] } : ids.length ? {} : {repairDates:[state.today]};
  return ids.length ? {releaseAssessments:ids} : {repairDates:[]};
}
export function adaptAfterCheckIn(state: StudentContext, reportsSubmitted:StudyReport[], confidenceChanged:boolean): ScheduleChangeProposal {
  const latest=state.checkIns.at(-1);
  const reports=state.logs.filter(l=>l.date===state.today);
  const reason=`Evening check-in: ${reports.reduce((n,l)=>n+l.actualMinutes,0)} minutes logged, ${reports.filter(l=>l.status==='missed').length} missed reports, ${Object.keys(latest?.confidence||{}).length} confidence updates`;
  return settleDraftMinor(state,propose(state,reason,state.today,state.semester.end,undefined,reportAdjustment(state,reportsSubmitted,confidenceChanged)));
}
export function apply(state: StudentContext, proposalId: string, approved: boolean): ScheduleChangeProposal {
  const proposal=requireRecord(state.proposals.find(p=>p.id===proposalId),'Proposal');
  if(proposal.status==='applied') return proposal;
  if(proposal.status!=='pending') throw new ServiceError('STALE_PROPOSAL','This proposal was discarded. Create a new preview.');
  if(proposal.sourceRevision!==state.revision) throw new ServiceError('STALE_PROPOSAL','State changed. Preview a fresh proposal.');
  if((proposal.severity==='major' || !minor(proposal.changes,state)) && !approved) throw new ServiceError('APPROVAL_REQUIRED','Approve this major change first.');
  if (proposal.commitmentChange) stageCommitment(state, proposal.commitmentChange);
  if (proposal.studyPlan) stageStudyPlanInput(state, proposal.studyPlan);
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
  if (proposal.studyPlan && !proposal.studyPlan.dayOff && state.profile.studyPlanning?.mode === 'timed' &&
      state.profile.studyPlanning.availabilityConfirmed) {
    state.studySuggestionsThrough = proposal.range?.end ?? horizonEnd(state);
    delete state.legacyStudyPlan;
  }
  if (state.legacyStudyPlan && !proposal.repairDates && !proposal.releaseAssessments && (!proposal.range || (proposal.range.start<=state.today && proposal.range.end>=state.profile.semesterEnd))) {
    delete state.legacyStudyPlan;
  }
  proposal.status='applied';
  return proposal;
}

function canExtend(state: StudentContext) {
  const settings = state.profile.studyPlanning;
  const through = horizonEnd(state);
  return state.clock?.mode !== 'simulated' && !state.legacyStudyPlan && settings?.mode === 'timed' &&
    settings.availabilityConfirmed && state.courses.length && state.availability.length &&
    through >= state.semester.start && through >= state.today &&
    (!state.studySuggestionsThrough || state.studySuggestionsThrough < through) &&
    !state.proposals.some(row => row.status === 'pending' && row.sourceRevision === state.revision);
}

export function academicServices(store: Store): Pick<ApplicationServices, 'importSyllabus' | 'generateSemesterPlan' | 'getSchedule' | 'previewCommitmentChange' | 'discardScheduleProposal' | 'refreshScheduleProposal' | 'recordGrade' | 'updateAcademicGoal' | 'previewScheduleChanges' | 'previewStudyPlan' | 'extendStudyPlan' | 'simulateScheduleChanges' | 'applyScheduleChanges' | 'getAcademicProgress'> {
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
      const courseAssessments = state.assessments.filter(a => a.courseId === assessment.courseId);
      const course = requireRecord(state.courses.find(c => c.id === assessment.courseId), 'Course');
      const evaluated = evaluateCourseGrade(course, courseAssessments);
      if (evaluated.executable) course.currentGrade = evaluated.currentGrade;
      previewAfterEdit(state, 'Grade updated: reconsider course priority and future study demand');
      return assessment;
    }),
    updateAcademicGoal: input => store.mutate(state => saveGoal(state,input)),
    async previewStudyPlan(input) { return previewStudyPlan(store, input); },
    async extendStudyPlan() {
      const current = store.read();
      const key = store.uploadDirectory + ':' + current.semester.id;
      if (!canExtend(current) || extending.has(key)) return { extended: false };
      extending.add(key);
      try {
        return await store.mutate(state => {
          if (!canExtend(state)) return { extended: false };
          const end = horizonEnd(state);
          const start = state.studySuggestionsThrough ? addDays(state.studySuggestionsThrough, 1) : state.today;
          const result = allocate(state, start, end, {}, undefined, Date.now(), true);
          const existing = new Set(state.sessions.map(session => session.id));
          validateSchedule(state, result.sessions, new Set(result.sessions.filter(session => !existing.has(session.id)).map(session => session.date)));
          state.sessions = result.sessions;
          state.studySuggestionsThrough = end;
          return { extended: true };
        });
      } finally { extending.delete(key); }
    },
    previewScheduleChanges: ({ reason, intent, applyIfSimple }) => store.mutate(state => {
      const proposal = preview(state, reason, intent);
      const {changes} = proposal;
      const target = intent?.postpone?.sessionId ?? (intent?.moves?.length === 1 ? intent.moves[0].sessionId : undefined);
      if (applyIfSimple && target && !proposal.studyLimitException && !proposal.unscheduledMinutes &&
          changes.length === 1 && changes[0].sessionId === target && changes[0].after) {
        proposal.sourceRevision = state.revision;
        apply(state,proposal.id,true);
        proposal.sourceRevision = state.revision+1;
      }
      return proposal;
    }),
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
      if (previous.commitmentChange) return previewCommitment(state, previous.commitmentChange,false);
      if (previous.repairDates || previous.releaseAssessments) return propose(state,previous.reason,state.today,state.semester.end,previous.intent,
        { ...(previous.repairDates?{repairDates:previous.repairDates}:{}), ...(previous.releaseAssessments?{releaseAssessments:previous.releaseAssessments}:{}) });
      if (!previous.intent && /^(?:postpone study on|move .+ into the freed slot|move .+ study to .* as capacity permits|protected .+ and moved flexible study sessions off)\b/i.test(previous.reason)) {
        throw new ServiceError('STALE_PROPOSAL', 'Enter the original scheduling request again to review it against current records.');
      }
      if (!previous.range) return preview(state, previous.reason, previous.intent);
      const { start, end } = previous.range;
      const proposal = propose(state, previous.reason, start, end, previous.intent);
      proposal.range = previous.range;
      return proposal;
    }),
    async applyScheduleChanges({ proposalId, approved }) {
      const staged = stagedStudyPlans.get(proposalId);
      const result = await store.mutate(state => {
        if (staged && !state.proposals.some(row => row.id === proposalId)) {
          if (staged.workspace !== store.uploadDirectory || staged.semester !== state.semester.id || staged.expires <= Date.now() ||
              staged.proposal.range?.start !== state.today) {
            throw new ServiceError('STALE_PROPOSAL', 'Refresh the study preview for this semester.');
          }
          state.proposals.push(structuredClone(staged.proposal));
        }
        return apply(state, proposalId, approved);
      });
      if (staged) stagedStudyPlans.delete(proposalId);
      return result;
    },
    async getAcademicProgress() {
      const state = store.read();
      const gradedCourses=state.courses.filter(c=>!c.details?.gradingMode||c.details.gradingMode==='weighted');
      const flexibleAssessments=(state.academicActivities||[]).filter(row=>row.aggregate&&row.flexible).map(row=>({id:row.id,completed:(row.completions||[]).length,required:row.flexible!.count,before:row.flexible!.milestone?.before,requiredBefore:row.flexible!.milestone?.count,completedBefore:row.flexible!.milestone?(row.completions||[]).filter(date=>date<row.flexible!.milestone!.before).length:undefined}));
      return { flexibleAssessments,completedMinutes: state.logs.reduce((n,l) => n+l.actualMinutes,0), plannedMinutes: state.sessions.filter(s => s.status === 'planned').reduce((n,s) => n+s.durationMinutes,0), completedSessions: state.sessions.filter(s => s.status === 'completed').length, averageGrade: Math.round(gradedCourses.reduce((n,c) => n+c.currentGrade,0)/Math.max(1,gradedCourses.length)) };
    }
  };
}
