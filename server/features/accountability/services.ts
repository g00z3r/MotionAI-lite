import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext, StudyLog, StudyReport } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { preview } from '../academic/services';
import { priority } from '../academic/engine';
export function recordStudy(state: StudentContext, input: StudyReport): StudyLog {
 const session=requireRecord(state.sessions.find(s=>s.id===input.sessionId),'Session');
 if(session.date>state.today)throw new ServiceError('FUTURE_SESSION','Cannot log a future session.');
 if(session.status!=='planned')throw new ServiceError('ALREADY_LOGGED','This session already has a result.');
 session.status=input.status;if(input.confidence!==undefined)requireRecord(state.courses.find(c=>c.id===session.courseId),'Course').confidence=input.confidence;
 const log:StudyLog={...input,id:randomUUID(),date:state.today};state.logs.push(log);return log;
}
export function accountabilityServices(store: Store):Pick<ApplicationServices,'logStudySession'|'submitCheckIn'|'getDailyBriefing'>{return {
 logStudySession:input=>store.mutate(state=>recordStudy(state,input)),
 submitCheckIn:input=>store.mutate(state=>{
  if(input.date!==state.today)throw new ServiceError('INVALID_DATE','Check in for the simulated current date.');
  if(new Set(input.reports.map(r=>r.sessionId)).size!==input.reports.length)throw new ServiceError('DUPLICATE_REPORT','Report each session once.');
  input.reports.forEach(report=>recordStudy(state,report));
  for(const [id,value]of Object.entries(input.confidence))requireRecord(state.courses.find(c=>c.id===id),'Course').confidence=value;
  const checkIn={id:randomUUID(),date:input.date,confidence:input.confidence,note:input.note};state.checkIns.push(checkIn);
  return {checkIn,proposal:preview(state,'Study adherence and confidence from evening check-in')};
 }),
 async getDailyBriefing({date}){
  const state=store.read();const sessions=state.sessions.filter(s=>s.date===date&&s.status==='planned');
  const plannedMinutes=sessions.reduce((n,s)=>n+s.durationMinutes,0),completedMinutes=state.logs.filter(l=>l.date===date).reduce((n,l)=>n+l.actualMinutes,0);
  const ranked=[...new Set(sessions.map(s=>s.courseId))].map(id=>requireRecord(state.courses.find(c=>c.id===id),'Course')).sort((a,b)=>priority(state,b,date)-priority(state,a,date)||a.id.localeCompare(b.id));
  const deadlines=state.assessments.filter(a=>a.gradePercent===null&&a.dueDate>=date).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).slice(0,3);
  const first=ranked[0];const assessment=first?deadlines.find(a=>a.courseId===first.id):undefined;
  const start=first?`Start with ${first.name}${assessment?` for your ${assessment.title} on ${assessment.dueDate}`:''}. Your current grade is ${first.currentGrade}% against a ${first.targetGrade}% goal, and confidence is ${first.confidence}/5.`:state.courses.length?'No study sessions are scheduled today. Ask me to adjust your plan if you want study time added.':'Start by adding a course.';
  const upcoming=deadlines.length?` Coming up: ${deadlines.map(a=>`${requireRecord(state.courses.find(c=>c.id===a.courseId),'Course').name} ${a.title}, ${a.dueDate}`).join('; ')}.`:'';
  return {id:`briefing-${date}`,date,plannedMinutes,completedMinutes,text:`${state.profile.name.split(' ')[0]}, you have ${plannedMinutes} minutes planned and ${completedMinutes} minutes logged today. ${start}${upcoming}`};
 }
};}
