import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { AcademicActivity, AcademicOccurrence, StudentContext } from '../../../shared/types';
import { academicDeadlines, academicOccurrences, activityAt, isClassKind, seriesAt } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import type { Store } from '../../core/store';
import { ServiceError, requireRecord } from '../../core/errors';
import { activitySchema, editActivitySchema } from './academicSchema';
import { changedBlockDates, previewAfterEdit } from './services';

const overlaps=(a:{start:string;end:string},b:{start:string;end:string})=>Date.parse(a.start)<Date.parse(b.end)&&Date.parse(a.end)>Date.parse(b.start);
export function opportunityAvailability(state:StudentContext,occurrence:AcademicOccurrence):string|null {
 if(occurrence.date<state.today)return 'This opportunity is in the past.';
 const weekday=(new Date(`${occurrence.date}T12:00:00Z`).getUTCDay()+6)%7+1;
 const clock=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3));
 if(!state.availability.some(w=>w.weekday===weekday&&instant(occurrence.date,clock(w.startTime),state.profile.timezone)<=Date.parse(occurrence.start)&&instant(occurrence.date,clock(w.endTime),state.profile.timezone)>=Date.parse(occurrence.end)))return 'It is outside your stated availability. Update availability or choose another session.';
 if(state.commitments.some(c=>overlaps(c,occurrence))||academicDeadlines(state).some(a=>a.start&&a.end&&overlaps({start:a.start,end:a.end},occurrence))||academicOccurrences(state,occurrence.date,occurrence.date).some(a=>a.activityId!==occurrence.activityId&&a.confirmed&&!a.optional&&overlaps(a,occurrence)))return 'It overlaps a protected class, commitment or assessment.';
 if(state.sessions.some(s=>s.mode==='timed'&&s.status==='completed'&&overlaps(s,occurrence)))return 'It overlaps completed study history.';
 return null;
}
export function validateActivity(state:StudentContext,activity:AcademicActivity){
 requireRecord(state.courses.find(c=>c.id===activity.courseId),'Course');
 const schedules=[activity.schedule,...(activity.changes||[]).map(c=>c.patch.schedule),...(activity.exceptions||[]).map(c=>c.patch.schedule)].filter(Boolean);
 for(const s of schedules)if(s&&(s.startDate<state.semester.start||s.endDate>state.semester.end))throw new ServiceError('INVALID_DATE',
  `${activity.title} runs from ${s.startDate} through ${s.endDate}, but the semester runs from ${state.semester.start} through ${state.semester.end}. Adjust the class dates or update the semester in Settings.`);
 if(activity.confirmed&&!activity.optional&&!activity.schedule)throw new ServiceError('INVALID_INPUT','A confirmed class needs explicit days, start and end times.');
 if(activity.kind==='officeHours'&&!activity.optional)throw new ServiceError('INVALID_INPUT','Office hours stay optional; confirm a single visit using attendance.');
 if(activity.contactId&&!state.courses.find(course=>course.id===activity.courseId)?.details?.people?.some(person=>person.id===activity.contactId))throw new ServiceError('NOT_FOUND','The selected contact does not belong to this course.');
 if(activity.relatedAssessmentId&&!state.assessments.some(a=>a.id===activity.relatedAssessmentId&&a.courseId===activity.courseId))throw new ServiceError('NOT_FOUND','Related assessment does not belong to this course.');
 if((activity.start||activity.end)&&(!activity.start||!activity.end||Date.parse(activity.start)>=Date.parse(activity.end)||!activity.dueDate||localParts(Date.parse(activity.start),state.profile.timezone).date!==activity.dueDate||localParts(Date.parse(activity.end)-1,state.profile.timezone).date!==activity.dueDate))throw new ServiceError('INVALID_DATE','Assessment times must be ordered on the deadline date.');
 if(activity.aggregate&&activity.dueDate)throw new ServiceError('INVALID_INPUT','A group cannot carry an individual assessment deadline.');
 if(activity.groupId&&!state.academicActivities?.some(row=>row.id===activity.groupId&&row.courseId===activity.courseId&&row.kind==='assessment'&&row.aggregate))throw new ServiceError('NOT_FOUND','Assessment group is not in this course.');
 if(activity.dueDate&&(activity.dueDate<state.semester.start||activity.dueDate>state.semester.end))throw new ServiceError('INVALID_DATE','Academic date is outside the semester.');
}
export function validateClassConflicts(state:StudentContext){
 const occurrences=protectedMeetings(state).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 const deadlines=academicDeadlines(state);
 for(let i=0;i<occurrences.length;i++){
  const a=occurrences[i];
  if((occurrences[i+1]&&overlaps(a,occurrences[i+1]))||state.commitments.some(c=>overlaps(a,c))||deadlines.some(b=>b.start&&b.end&&overlaps(a,{start:b.start,end:b.end})))throw new ServiceError('CONFLICT',`${a.title} conflicts with another protected academic activity or commitment. Resolve it before saving.`);
 }
}
export const protectedMeetings = (state:StudentContext) =>
 academicOccurrences(state,state.today,state.semester.end).filter(a=>a.confirmed&&!a.optional);
export function activityServices(store:Store):Pick<ApplicationServices,'saveAcademicActivity'|'editAcademicActivity'|'attendAcademicOpportunity'>{return {
 saveAcademicActivity:async raw=>{const input=activitySchema.parse(raw.activity);return store.mutate(state=>{
  const old=input.id?requireRecord(state.academicActivities?.find(a=>a.id===input.id),'Academic activity'):undefined;
  if(old&&academicOccurrences(state,state.semester.start,state.today).some(a=>a.activityId===old.id&&a.date<state.today))throw new ServiceError('HISTORY_PROTECTED','Use occurrence or future-series editing to preserve past classes.');
  const activity={...input,id:old?.id||randomUUID()};validateActivity(state,activity);
  if(activity.kind==='assessment'&&activity.dueDate&&activity.weightPercent!==undefined&&activity.weightPercent!==null&&!activity.aggregate&&!activity.informational&&!activity.optionalAssessment){
   if(state.assessments.some(a=>a.courseId===activity.courseId&&a.title.toLowerCase()===activity.title.toLowerCase()))throw new ServiceError('CONFLICT','A matching dated assessment already exists. Edit it through assessment management.');
   state.assessments.push({id:activity.id,courseId:activity.courseId,title:activity.title,dueDate:activity.dueDate,start:activity.start,end:activity.end,weightPercent:activity.weightPercent,gradePercent:null,remainingCorrection:old?.remainingCorrection,workload:old?.workload,estimatedStudyMinutes:old?.estimatedStudyMinutes,groupId:activity.groupId,evidence:activity.evidence,submission:activity.submission});
   state.academicActivities=(state.academicActivities||[]).filter(a=>a.id!==activity.id);previewAfterEdit(state,'Missing assessment details resolved: prioritize its deadline');return activity;
  }
  const before = protectedMeetings(state);
  if(old)Object.assign(old,activity);else(state.academicActivities||=[]).push(activity);
  validateClassConflicts(state);previewAfterEdit(state,'Academic activity saved: reconcile protected classes and study time',
    (isClassKind(activity.kind)||activity.optional)?{repairDates:changedBlockDates(state,before,protectedMeetings(state))}:{});return activity;
 });},
 editAcademicActivity:async raw=>{const input=editActivitySchema.parse(raw);return store.mutate(state=>{
  const activity=requireRecord(state.academicActivities?.find(a=>a.id===input.id),'Academic activity');
  const before = protectedMeetings(state);
  const date=input.scope==='all'&&state.today<state.semester.start?state.semester.start:input.scope==='all'?state.today:input.date;
  if(date<state.today||date<state.semester.start||date>state.semester.end)throw new ServiceError('HISTORY_PROTECTED','Only current and future academic occurrences can change.');
  const previous=activityAt(activity,date);
  if(input.patch.schedule&&previous.schedule&&input.scope==='one')input.patch.schedule={...input.patch.schedule,startDate:date,endDate:date,weekdays:[(new Date(`${date}T12:00Z`).getUTCDay()+6)%7+1]};
  if(input.scope==='one'){
   if(!academicOccurrences(state,date,date).some(a=>a.activityId===activity.id))throw new ServiceError('NOT_FOUND','No occurrence on that date.');
   activity.exceptions=[...(activity.exceptions||[]).filter(e=>e.date!==date),{date,patch:input.patch}];
  }else{
   let changes=activity.changes||[];
   if(input.scope==='all'&&isClassKind(activity.kind)){
    // A remaining-series edit supersedes those fields in later segments.
    changes=changes.flatMap(change=>{
     if(change.from<date)return [change];
     const patch={...change.patch};
     for(const field of Object.keys(input.patch) as (keyof typeof patch)[])delete patch[field];
     return Object.keys(patch).length?[{...change,patch}]:[];
    });
   }
   activity.changes=[...changes,{from:date,patch:input.patch}];
  }
  validateActivity(state,input.scope==='one'?activityAt(activity,date):seriesAt(activity,date));validateActivity(state,activity);validateClassConflicts(state);
  previewAfterEdit(state,'Academic recurrence changed: reconcile future study sessions',{repairDates:changedBlockDates(state,before,protectedMeetings(state))});return activity;
 });},
 attendAcademicOpportunity:input=>store.mutate(state=>{
  const activity=activityAt(requireRecord(state.academicActivities?.find(a=>a.id===input.activityId),'Academic opportunity'),input.date);
  if(!activity.optional||!['officeHours','review','help'].includes(activity.kind))throw new ServiceError('INVALID_INPUT','Choose an optional office-hours or help session.');
  if(activity.appointmentOnly)throw new ServiceError('INVALID_INPUT','Arrange an appointment first; then add the confirmed meeting as a commitment.');
  const occurrence=requireRecord(academicOccurrences(state,input.date,input.date).find(a=>a.activityId===activity.id),'Opportunity occurrence');
  const id=`attendance:${occurrence.id}`;
  const existing=state.commitments.find(c=>c.id===id);if(existing)return existing;
  const unavailable=opportunityAvailability(state,occurrence);if(unavailable)throw new ServiceError('CONFLICT',unavailable);
  const commitment={id,category:'appointment' as const,title:`${activity.title}${activity.location?` · ${activity.location}`:''}`,start:occurrence.start,end:occurrence.end};
  state.commitments.push(commitment);previewAfterEdit(state,'Office-hours attendance confirmed: fit study around the visit',{repairDates:[input.date]});return commitment;
 })
};}
