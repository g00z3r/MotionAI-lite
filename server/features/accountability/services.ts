import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext, StudyLog, StudyReport } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { adaptAfterCheckIn, previewAfterEdit, reportAdjustment } from '../academic/services';
import { academicBriefing } from '../academic/planning';
import { workloadBasis } from '../academic/workloadEstimate';
import { academicDeadlines } from '../../../shared/academicCalendar';
import { independentReportSchema, studyReportSchema } from '../../core/validation';

export function recordStudy(state: StudentContext, input: StudyReport): StudyLog {
  studyReportSchema.parse(input);
  const session = requireRecord(state.sessions.find(s => s.id === input.sessionId), 'Session');
  if (session.date > state.today) throw new ServiceError('FUTURE_SESSION', 'Cannot log a future session.');
  if (session.status !== 'planned') throw new ServiceError('ALREADY_LOGGED', 'This session already has a result.');
  if (session.blockKind === 'general' && input.assessmentId) {
    const linked = requireRecord(academicDeadlines(state).find(a => a.id === input.assessmentId), 'Assessment');
    session.courseId = linked.courseId;
    session.assessmentId = linked.id;
  } else if (session.blockKind === 'general' && input.courseId) {
    requireRecord(state.courses.find(c => c.id === input.courseId), 'Course');
    session.courseId = input.courseId;
  }
  const item = academicDeadlines(state).find(a=>a.id===session.assessmentId && a.courseId===session.courseId);
  const evidence = item && workloadBasis(state,item);
  if ((input.pagesRead!==undefined && evidence?.category!=='reading') || (input.remainingMinutes!==undefined && !item))
    throw new ServiceError('INVALID_INPUT','This progress measure does not apply to this work.');
  session.status = input.status;
  if (input.confidence !== undefined && session.courseId) requireRecord(state.courses.find(c => c.id === session.courseId), 'Course').confidence = input.confidence;
  const log: StudyLog = { ...input, ...(evidence && {workloadEvidence:evidence}), id: randomUUID(), date: state.today };
  state.logs.push(log);
  return log;
}

export function accountabilityServices(store: Store): Pick<ApplicationServices, 'reportAssessmentWork' | 'logStudySession' | 'submitCheckIn' | 'getDailyBriefing'> {
  return {
    reportAssessmentWork: raw=>store.mutate(state=>{
      const {assessmentId,sourceRevision,actualMinutes,...entry}=independentReportSchema.parse(raw);
      if (sourceRevision!==state.revision) throw new ServiceError('STALE_PROPOSAL','The workspace changed. Refresh before reporting study.');
      const item=requireRecord(academicDeadlines(state).find(a=>a.id===assessmentId),'Assessment');
      const sessionId=randomUUID();
      state.sessions.push({id:sessionId,courseId:item.courseId,assessmentId,date:state.today,mode:'flexible',status:'planned',
        title:'Independent study · '+item.title,durationMinutes:actualMinutes ?? 0});
      const log=recordStudy(state,{...entry,sessionId,status:'completed',actualMinutes:actualMinutes ?? 0,
        ...(actualMinutes === undefined && {timeNotReported:true})});
      previewAfterEdit(state,'Independent study reported',reportAdjustment(state,[log]));
      return log;
    }),
    logStudySession: input => store.mutate(state => {
      const log = recordStudy(state, input);
      previewAfterEdit(state, 'Study reported: review what still needs attention', reportAdjustment(state,[input]));
      return log;
    }),
    submitCheckIn: input => store.mutate(state => {
      if (input.date !== state.today) throw new ServiceError('INVALID_DATE', 'Check in for the current workspace date.');
      if (new Set(input.reports.map(r => r.sessionId)).size !== input.reports.length) throw new ServiceError('DUPLICATE_REPORT', 'Report each session once.');
      input.reports.forEach(report => recordStudy(state, report));
      for (const [id, value] of Object.entries(input.confidence)) requireRecord(state.courses.find(c => c.id === id), 'Course').confidence = value;
      const checkIn = { id: randomUUID(), date: input.date, confidence: input.confidence, note: input.note };
      state.checkIns.push(checkIn);
      return { checkIn, proposal: adaptAfterCheckIn(state,input.reports,Object.keys(input.confidence).length>0) };
    }),
    async getDailyBriefing({ date }) {
      return academicBriefing(store.read(), date);
    }
  };
}
