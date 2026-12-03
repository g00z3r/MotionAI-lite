import { randomUUID } from 'node:crypto';
import { mkdir,writeFile,unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ApplicationServices } from '../../../shared/services';
import type { AcademicActivity, Assessment, ConfirmSyllabusInput, StudentContext } from '../../../shared/types';
import { academicTitleKey as key } from '../../../shared/syllabusReview';
import { localParts } from '../../../shared/calendarTime';
import { activityAt } from '../../../shared/academicCalendar';
import type { Store } from '../../core/store';
import { ServiceError, requireRecord } from '../../core/errors';
import { confirmSyllabusSchema } from './academicSchema';
import { pdfBytes } from './pdfLayout';
import { syllabusKey } from './syllabus';
import { validateActivity, validateClassConflicts } from './activities';
import { previewAfterEdit } from './services';

function saveReview(state:StudentContext,input:ConfirmSyllabusInput,blob:string,size:number){
 const receipt=state.syllabusImports?.find(r=>r.key===input.importKey);
 if(receipt)return {...receipt,assessments:0,activities:0,reused:true};
 if(input.semesterId!==state.semester.id)throw new ServiceError('SEMESTER_CHANGED','This review belongs to another semester.');
 if(input.sourceRevision!==state.revision || input.clockKey!==state.clock?.key)throw new ServiceError('STALE_REVIEW','The planner or effective date changed since extraction. Refresh the review and inspect differences before confirming.');
 const draft=input.draft;
 if(!draft.courseName||!draft.courseCode)throw new ServiceError('INVALID_INPUT','Enter the reviewed course name and code.');
 let course=input.courseId?requireRecord(state.courses.find(c=>c.id===input.courseId),'Course'):undefined;
 if(!course){
  if(state.courses.some(c=>key(c.code)===key(draft.courseCode!)))throw new ServiceError('CONFLICT','A course with this code already exists. Select it to review updates.');
  course={id:randomUUID(),name:draft.courseName,code:draft.courseCode,color:'#8170d9',difficulty:3,confidence:3,targetGrade:85,currentGrade:0,details:draft.details};
  state.courses.push(course);state.goals.push({id:randomUUID(),courseId:course.id,targetGrade:85,weeklyMinutes:240});
 }else if(draft.details)course.details={...course.details,...draft.details};
 let assessmentCount=0,activityCount=0;
 for(const row of draft.assessments.filter(r=>r.include!==false)){
  if(row.dueDate&&(row.dueDate<state.semester.start||row.dueDate>state.semester.end))throw new ServiceError('INVALID_DATE',`${row.title}: deadline is outside the selected semester. Select the matching term or correct/exclude the row.`);
  if(row.quality?.status==='conflicting'&&!row.replace)throw new ServiceError('CONFLICT',`${row.title}: resolve the conflicting source evidence and mark it reviewed.`);
  const matches=state.assessments.filter(a=>a.courseId===course!.id&&key(a.title)===key(row.title));
  if(matches.length>1&&!row.existingId)throw new ServiceError('CONFLICT',`${row.title}: select which existing assessment this updates.`);
  const old=row.existingId?requireRecord(state.assessments.find(a=>a.id===row.existingId&&a.courseId===course!.id),'Existing assessment'):matches[0];
  if(old&&(!row.dueDate||row.weightPercent===null||row.aggregate))continue; // supplementary omissions never erase confirmed facts
  if(row.dueDate&&row.weightPercent!==null&&!row.aggregate){
   if(row.start&&row.end&&(localParts(Date.parse(row.start),state.profile.timezone).date!==row.dueDate||localParts(Date.parse(row.end)-1,state.profile.timezone).date!==row.dueDate))throw new ServiceError('INVALID_DATE','Assessment times must belong to the reviewed deadline date.');
   const change=old&&(old.dueDate!==row.dueDate||old.weightPercent!==row.weightPercent||row.start&&row.start!==old.start||row.end&&row.end!==old.end);
   if(change&&!row.replace)throw new ServiceError('CONFLICT',`${row.title}: existing ${old.dueDate}, ${old.weightPercent}%; proposed ${row.dueDate}, ${row.weightPercent}%. Explicitly approve this replacement.`);
   if(change&&(old.dueDate<state.today||old.gradePercent!==null||state.sessions.some(s=>s.assessmentId===old.id&&(s.status!=='planned'||s.date<state.today))))throw new ServiceError('HISTORY_PROTECTED',`${row.title} has historical work. Preserve it and make a targeted reviewed edit instead.`);
   if(old){Object.assign(old,{title:row.title,dueDate:row.dueDate,weightPercent:row.weightPercent,evidence:row.evidence,submission:row.submission});if(row.start&&row.end)Object.assign(old,{start:row.start,end:row.end});else if(change&&old.start){delete old.start;delete old.end;}}
   else{const a:Assessment={id:randomUUID(),courseId:course.id,title:row.title,dueDate:row.dueDate,weightPercent:row.weightPercent,gradePercent:null,evidence:row.evidence,submission:row.submission,...(row.start&&row.end?{start:row.start,end:row.end}:{})};state.assessments.push(a);assessmentCount++;}
   state.academicActivities=(state.academicActivities||[]).filter(a=>!(a.kind==='assessment'&&a.courseId===course!.id&&key(a.title)===key(row.title)));
  }else{
   const fact:AcademicActivity={id:randomUUID(),courseId:course.id,kind:'assessment',title:row.title,optional:true,confirmed:false,dueDate:row.dueDate,weightPercent:row.weightPercent,aggregate:row.aggregate,evidence:row.evidence,quality:row.quality,submission:row.submission};
   const previous=state.academicActivities?.find(a=>a.kind==='assessment'&&a.courseId===course!.id&&key(a.title)===key(row.title));
   if(previous){if((previous.dueDate!==fact.dueDate||previous.weightPercent!==fact.weightPercent)&&!row.replace)throw new ServiceError('CONFLICT',`${row.title}: explicitly approve updating this incomplete grading fact.`);Object.assign(previous,{...fact,id:previous.id});}
   else{(state.academicActivities||=[]).push(fact);activityCount++;}
  }
 }
 for(const row of (draft.activities||[]).filter(a=>a.include!==false)){
  const {include,existingId,replace,id,...fields}=row;
  const previous=existingId?requireRecord(state.academicActivities?.find(a=>a.id===existingId&&a.courseId===course!.id),'Existing activity'):state.academicActivities?.find(a=>a.courseId===course!.id&&a.kind===row.kind&&key(a.title)===key(row.title)&&a.section===row.section);
  const activity:AcademicActivity={...fields,id:previous?.id||randomUUID(),courseId:course.id};
  validateActivity(state,activity);
  if(previous){
   const current=activityAt(previous,state.today);
   if(JSON.stringify(current.schedule)!==JSON.stringify(activity.schedule)||current.location!==activity.location||current.confirmed!==activity.confirmed||current.optional!==activity.optional){
    if(!replace)throw new ServiceError('CONFLICT',`${activity.title}: schedule or location differs. Review and explicitly approve the change.`);
    previous.changes=[...(previous.changes||[]),{from:state.today,patch:{title:activity.title,optional:activity.optional,confirmed:activity.confirmed,section:activity.section,person:activity.person,appointmentOnly:activity.appointmentOnly,...(activity.schedule?{schedule:activity.schedule}:{}),...(activity.location?{location:activity.location}:{})}}];
    validateActivity(state,activityAt(previous,state.today));
   }
  }else{(state.academicActivities||=[]).push(activity);activityCount++;}
 }
 for(const row of draft.exceptions||[]){
  if(row.startDate<state.semester.start||row.endDate>state.semester.end)throw new ServiceError('INVALID_DATE','Review exceptions outside the selected semester.');
  if(!state.academicExceptions?.some(e=>e.courseId===course!.id&&e.startDate===row.startDate&&e.endDate===row.endDate&&e.title===row.title))(state.academicExceptions||=[]).push({...row,id:randomUUID(),courseId:course.id});
 }
 validateClassConflicts(state);
 const document={id:randomUUID(),courseId:course.id,title:input.filename.replace(/\.pdf$/i,''),filename:input.filename,size,uploadedAt:new Date().toISOString(),blob,knowledge:draft.knowledge?.filter(f=>f.include!==false)};state.documents.push(document);
 (state.syllabusImports||=[]).push({key:input.importKey,courseId:course.id,documentId:document.id});
 previewAfterEdit(state,'Reviewed syllabus saved: reconcile course priorities and confirmed academic activities');
 return {courseId:course.id,documentId:document.id,assessments:assessmentCount,activities:activityCount,reused:false};
}
export function syllabusServices(store:Store):Pick<ApplicationServices,'confirmSyllabus'>{return {
 async confirmSyllabus(raw){
  const input=confirmSyllabusSchema.parse(raw),bytes=pdfBytes({filename:input.filename,pdfBase64:input.pdfBase64});
  if(input.semesterId!==store.read().semester.id)throw new ServiceError('SEMESTER_CHANGED','This review belongs to another semester.');
  if(syllabusKey(bytes)!==input.importKey)throw new ServiceError('INVALID_INPUT','Source file does not match this review. Extract it again.');
  const existing=store.read().syllabusImports?.find(r=>r.key===input.importKey);
  if(existing){if(input.courseId&&existing.courseId!==input.courseId)throw new ServiceError('CONFLICT','This document was already imported into a different course.');return {courseId:existing.courseId,documentId:existing.documentId,assessments:0,activities:0,reused:true};}
  const blob=randomUUID();await mkdir(store.uploadDirectory,{recursive:true});await writeFile(resolve(store.uploadDirectory,blob),bytes);
  try{const result=await store.mutate(state=>saveReview(state,input,blob,bytes.length));if(result.reused)await unlink(resolve(store.uploadDirectory,blob)).catch(()=>{});return result;}
  catch(error){await unlink(resolve(store.uploadDirectory,blob)).catch(()=>{});throw error;}
 }
};}
