import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { AcademicActivity, AcademicOccurrence, StudentContext } from '../../../shared/types';
import { academicOccurrences, activityAt } from '../../../shared/academicCalendar';
import { instant } from '../../../shared/calendarTime';
import type { Store } from '../../core/store';
import { ServiceError, requireRecord } from '../../core/errors';
import { activitySchema, editActivitySchema } from './academicSchema';
import { previewAfterEdit } from './services';

const overlaps=(a:{start:string;end:string},b:{start:string;end:string})=>Date.parse(a.start)<Date.parse(b.end)&&Date.parse(a.end)>Date.parse(b.start);
export function opportunityAvailability(state:StudentContext,occurrence:AcademicOccurrence):string|null {
 if(occurrence.date<state.today)return 'This opportunity is in the past.';
 const weekday=(new Date(`${occurrence.date}T12:00:00Z`).getUTCDay()+6)%7+1;
 const clock=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3));
 if(!state.availability.some(w=>w.weekday===weekday&&instant(occurrence.date,clock(w.startTime),state.profile.timezone)<=Date.parse(occurrence.start)&&instant(occurrence.date,clock(w.endTime),state.profile.timezone)>=Date.parse(occurrence.end)))return 'It is outside your stated availability. Update availability or choose another session.';
 if(state.commitments.some(c=>overlaps(c,occurrence))||state.assessments.some(a=>a.start&&a.end&&overlaps({start:a.start,end:a.end},occurrence))||academicOccurrences(state,occurrence.date,occurrence.date).some(a=>a.activityId!==occurrence.activityId&&a.confirmed&&!a.optional&&overlaps(a,occurrence)))return 'It overlaps a protected class, commitment or assessment.';
 if(state.sessions.some(s=>s.mode==='timed'&&s.status==='completed'&&overlaps(s,occurrence)))return 'It overlaps completed study history.';
 return null;
}
export function validateActivity(state:StudentContext,activity:AcademicActivity){
 requireRecord(state.courses.find(c=>c.id===activity.courseId),'Course');
 const schedules=[activity.schedule,...(activity.changes||[]).map(c=>c.patch.schedule),...(activity.exceptions||[]).map(c=>c.patch.schedule)].filter(Boolean);
 for(const s of schedules)if(s&&(s.startDate<state.semester.start||s.endDate>state.semester.end))throw new ServiceError('INVALID_DATE','Activity must stay within the selected semester.');
 if(activity.confirmed&&!activity.optional&&!activity.schedule)throw new ServiceError('INVALID_INPUT','A confirmed class needs explicit days, start and end times.');
 if(activity.kind==='officeHours'&&!activity.optional)throw new ServiceError('INVALID_INPUT','Office hours stay optional; confirm a single visit using attendance.');
 if(activity.relatedAssessmentId&&!state.assessments.some(a=>a.id===activity.relatedAssessmentId&&a.courseId===activity.courseId))throw new ServiceError('NOT_FOUND','Related assessment does not belong to this course.');
 if(activity.dueDate&&(activity.dueDate<state.semester.start||activity.dueDate>state.semester.end))throw new ServiceError('INVALID_DATE','Academic date is outside the semester.');
}
export function validateClassConflicts(state:StudentContext, edited?:{id:string;start:string;end:string}){
 const occurrences=academicOccurrences(state,edited?.start||state.today,edited?.end||state.semester.end).filter(a=>a.confirmed&&!a.optional);
 for(let i=0;i<occurrences.length;i++){
  const a=occurrences[i];
  if(edited&&a.activityId!==edited.id)continue;
  const others=edited?occurrences.filter(b=>b.id!==a.id):occurrences.slice(i+1);
  if(others.some(b=>overlaps(a,b))||state.commitments.some(c=>overlaps(a,c))||state.assessments.some(b=>b.start&&b.end&&overlaps(a,{start:b.start,end:b.end})))throw new ServiceError('CONFLICT',`${a.title} conflicts with another protected academic activity or commitment. Resolve it before saving.`);
 }
}
export function activityServices(store:Store):Pick<ApplicationServices,'saveAcademicActivity'|'editAcademicActivity'|'attendAcademicOpportunity'>{return {
 saveAcademicActivity:async raw=>{const input=activitySchema.parse(raw.activity);return store.mutate(state=>{
  const old=input.id?requireRecord(state.academicActivities?.find(a=>a.id===input.id),'Academic activity'):undefined;
  if(old&&academicOccurrences(state,state.semester.start,state.today).some(a=>a.activityId===old.id&&a.date<state.today))throw new ServiceError('HISTORY_PROTECTED','Use occurrence or future-series editing to preserve past classes.');
  const activity={...input,id:old?.id||randomUUID()};validateActivity(state,activity);
  if(activity.kind==='assessment'&&activity.dueDate&&activity.weightPercent!==undefined&&activity.weightPercent!==null&&!activity.aggregate){
   if(state.assessments.some(a=>a.courseId===activity.courseId&&a.title.toLowerCase()===activity.title.toLowerCase()))throw new ServiceError('CONFLICT','A matching dated assessment already exists. Edit it through assessment management.');
   state.assessments.push({id:activity.id,courseId:activity.courseId,title:activity.title,dueDate:activity.dueDate,weightPercent:activity.weightPercent,gradePercent:null,evidence:activity.evidence,submission:activity.submission});
   state.academicActivities=(state.academicActivities||[]).filter(a=>a.id!==activity.id);previewAfterEdit(state,'Missing assessment details resolved: prioritize its deadline');return activity;
  }
  if(old)Object.assign(old,activity);else(state.academicActivities||=[]).push(activity);
  validateClassConflicts(state,{id:activity.id,start:state.today,end:state.semester.end});previewAfterEdit(state,'Academic activity saved: reconcile protected classes and study time');return activity;
 });},
 editAcademicActivity:async raw=>{const input=editActivitySchema.parse(raw);return store.mutate(state=>{
  const activity=requireRecord(state.academicActivities?.find(a=>a.id===input.id),'Academic activity');
  const date=input.scope==='all'?state.today:input.date;
  if(date<state.today||date<state.semester.start||date>state.semester.end)throw new ServiceError('HISTORY_PROTECTED','Only current and future academic occurrences can change.');
  const previous=activityAt(activity,date);
  if(input.patch.schedule&&previous.schedule&&input.scope==='one')input.patch.schedule={...input.patch.schedule,startDate:date,endDate:date,weekdays:[(new Date(`${date}T12:00Z`).getUTCDay()+6)%7+1]};
  if(input.scope==='one'){
   if(!academicOccurrences(state,date,date).some(a=>a.activityId===activity.id))throw new ServiceError('NOT_FOUND','No occurrence on that date.');
   activity.exceptions=[...(activity.exceptions||[]).filter(e=>e.date!==date),{date,patch:input.patch}];
  }else activity.changes=[...(activity.changes||[]),{from:date,patch:input.patch}];
  validateActivity(state,activityAt(activity,date));validateActivity(state,activity);validateClassConflicts(state,{id:activity.id,start:date,end:input.scope==='one'?date:state.semester.end});previewAfterEdit(state,'Academic recurrence changed: reconcile future study sessions');return activity;
 });},
 attendAcademicOpportunity:input=>store.mutate(state=>{
  const activity=activityAt(requireRecord(state.academicActivities?.find(a=>a.id===input.activityId),'Academic opportunity'),input.date);
  if(!activity.optional||!['officeHours','review','help'].includes(activity.kind))throw new ServiceError('INVALID_INPUT','Choose an optional office-hours or help session.');
  if(activity.appointmentOnly)throw new ServiceError('INVALID_INPUT','Arrange an appointment first; then add the confirmed meeting as a commitment.');
  const occurrence=requireRecord(academicOccurrences(state,input.date,input.date).find(a=>a.activityId===activity.id),'Opportunity occurrence');
  const id=`attendance:${occurrence.id}`;
  const existing=state.commitments.find(c=>c.id===id);if(existing)return existing;
  const unavailable=opportunityAvailability(state,occurrence);if(unavailable)throw new ServiceError('CONFLICT',unavailable);
  const commitment={id,title:`${activity.title}${activity.location?` · ${activity.location}`:''}`,start:occurrence.start,end:occurrence.end};
  state.commitments.push(commitment);previewAfterEdit(state,'Office-hours attendance confirmed: fit study around the visit without increasing weekly targets');return commitment;
 })
};}
