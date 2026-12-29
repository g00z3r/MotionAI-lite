import { randomUUID } from 'node:crypto';
import { mkdir,writeFile,unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ApplicationServices } from '../../../shared/services';
import type { AcademicActivity, Assessment, ConfirmSyllabusInput, StudentContext } from '../../../shared/types';
import { academicTitleKey as key, isDatedAssessment, reviewedSemesterBounds, reviewIssues } from '../../../shared/syllabusReview';
import { courseIdentityMatches, importedCourseCode } from '../../../shared/courseIdentity';
import { localParts } from '../../../shared/calendarTime';
import { academicDeadlines, deliveryLabel, seriesAt } from '../../../shared/academicCalendar';
import type { Store } from '../../core/store';
import { ServiceError, requireRecord } from '../../core/errors';
import { confirmSyllabusSchema } from './academicSchema';
import { syllabusBytes } from './documentLayout';
import { syllabusKey } from './syllabus';
import { protectedMeetings, validateActivity, validateClassConflicts } from './activities';
import { changedBlockDates, previewAfterEdit } from './services';
import { defaultCourseStudyMinutes, nextCourseColor } from '../../../shared/studyWorkload';

const protectedBlocks=(state:StudentContext)=>[...protectedMeetings(state),
 ...academicDeadlines(state).flatMap(a=>a.start&&a.end?[{id:a.id,start:a.start,end:a.end}]:[])];

export function saveReviewIntoState(
 state:StudentContext,
 input:ConfirmSyllabusInput,
 blob:string,
 size:number,
 options?:{skipRevisionCheck?:boolean;skipPreview?:boolean;matchByCode?:boolean}
){
 const receipt=state.syllabusImports?.find(r=>r.key===input.importKey);
 if(receipt){
  if(input.courseId&&input.courseId!==receipt.courseId)throw new ServiceError('CONFLICT','This document was already imported into a different course.');
  return {...receipt,assessments:0,activities:0,reused:true};
 }
 if(input.semesterId!==state.semester.id)throw new ServiceError('SEMESTER_CHANGED','This review belongs to another semester.');
 if(!options?.skipRevisionCheck&&input.sourceRevision!==state.revision)throw new ServiceError('STALE_REVIEW','The planner changed since extraction. Refresh the review and inspect differences before confirming.');
 const draft=input.draft;
 const protectedBefore=protectedBlocks(state);
 if(input.extendSemester){
  const required=reviewedSemesterBounds(draft,state.semester);
  if(!required||input.extendSemester.start!==required.start||input.extendSemester.end!==required.end)
   throw new ServiceError('INVALID_DATE','Review the semester dates again before extending the term.');
  Object.assign(state.semester,required);
  state.profile.semesterStart=required.start;
  state.profile.semesterEnd=required.end;
 }
 if(!draft.courseName||!draft.courseCode)throw new ServiceError('INVALID_INPUT','Enter the reviewed course name and code.');
 const issue=reviewIssues(draft,state).find(issue=>issue.blocking);
 if(issue)throw new ServiceError('INVALID_INPUT',issue.message);
 let course=input.courseId?requireRecord(state.courses.find(c=>c.id===input.courseId),'Course'):undefined;
 if(!course&&options?.matchByCode){
  const matches=courseIdentityMatches({code:draft.courseCode,name:draft.courseName,crossListedCodes:draft.details?.crossListedCodes},
    state.courses.map(c=>({code:c.code,name:c.name,crossListedCodes:c.details?.crossListedCodes,id:c.id})));
  if(matches.length===1)course=state.courses.find(c=>c.id===matches[0].id);
 }
 const savedPeople=course?.details?.people;
 if(!course){
  if(state.courses.some(c=>key(c.code)===key(draft.courseCode!)))throw new ServiceError('CONFLICT','A course with this code already exists. Select it to review updates.');
  course={id:randomUUID(),name:draft.courseName,code:draft.courseCode,color:nextCourseColor(state.courses.map(c=>c.color)),difficulty:3,confidence:3,targetGrade:85,currentGrade:0,details:draft.details};
  state.courses.push(course);state.goals.push({id:randomUUID(),courseId:course.id,targetGrade:85,weeklyMinutes:defaultCourseStudyMinutes});
 }else{
  // Enrich a timetable-created placeholder course name (where name === code) with the syllabus course name.
  if(key(course.name)===key(course.code)&&key(draft.courseName)!==key(course.code)){
   course.name=draft.courseName;
  }
  const normalized = importedCourseCode(course.code);
  if (normalized && key(normalized) !== key(course.code) && key(normalized) === key(draft.courseCode) &&
      !state.courses.some(other => other.id !== course?.id && key(other.code) === key(normalized))) {
    course.code = normalized;
    course.name = draft.courseName;
  }
  if(draft.details){
   const fields=Object.fromEntries(Object.entries(draft.details).filter(([,value])=>value!==null&&value!==undefined&&(!Array.isArray(value)||value.length>0)));
   delete fields.people;
   course.details={...course.details,...fields};
  }
 }
 const reviewedPeople=draft.details?.people||[];
 const personKey=(name:string)=>key(name.replace(/^(?:dr|prof)\.?\s+/i,''));
 const resolvedContactIds=new Map<string,string>();
 if (reviewedPeople.length) {
   course.details??={};
   const saved=savedPeople?[...savedPeople]:[];
   for (const person of reviewedPeople) {
     const matches=saved.filter(old=>(person.email&&old.email?.toLowerCase()===person.email.toLowerCase()&&(!person.name||!old.name||personKey(person.name)===personKey(old.name)))||
       (person.name&&old.name&&personKey(person.name)===personKey(old.name)&&(!person.email||!old.email||person.email.toLowerCase()===old.email.toLowerCase())));
     const sameId=saved.find(old=>old.id===person.id);
     if(sameId){resolvedContactIds.set(person.id,sameId.id);continue;}
     if(matches.length===1){
       const old=matches[0];
       for(const field of ['name','email','office','role','other'] as const) if(person[field]&&!old[field]) Object.assign(old,{[field]:person[field]});
       old.evidence=[...(old.evidence||[]),...(person.evidence||[])].slice(0,30);
       resolvedContactIds.set(person.id,old.id);
     }else{saved.push(person);resolvedContactIds.set(person.id,person.id);}
   }
   if(saved.length>30)throw new ServiceError('INVALID_INPUT','This course would have more than 30 contacts. Remove duplicate or unused contacts first.');
   course.details.people=saved;
 }
 if(course.details?.delivery)course.details.delivery=deliveryLabel(course.details.delivery);
 const rows=draft.assessments.filter(row=>row.include!==false);
 const groupIds=new Map(rows.filter(row=>row.aggregate).map(row=>[key(row.title),
   state.academicActivities?.find(old=>old.courseId===course!.id&&old.kind==='assessment'&&old.aggregate&&key(old.title)===key(row.title))?.id||
   state.assessments.find(old=>old.courseId===course!.id&&key(old.title)===key(row.title))?.id||randomUUID()]));
 let assessmentCount=0,activityCount=0;
 const updatedAssessments=new Set<string>(),updatedActivities=new Set<string>();
 for(const row of rows){
  const groupId=row.parentTitle?groupIds.get(key(row.parentTitle)):undefined;
  const matches=state.assessments.filter(a=>a.courseId===course!.id&&key(a.title)===key(row.title));
  if(matches.length>1&&!row.existingId)throw new ServiceError('CONFLICT',`${row.title}: select which existing assessment this updates.`);
  const old=row.existingId?requireRecord(state.assessments.find(a=>a.id===row.existingId&&a.courseId===course!.id),'Existing assessment'):matches[0];
  const priorFact=state.academicActivities?.find(a=>a.kind==='assessment'&&a.courseId===course.id&&key(a.title)===key(row.title));
  if(old&&row.aggregate){
   if(!row.replace||old.dueDate<state.today||old.gradePercent!==null||state.sessions.some(session=>session.assessmentId===old.id))throw new ServiceError('HISTORY_PROTECTED',row.title+': an existing graded, historical or planned assessment cannot be converted into a group. Preserve it and use a separate group. For unlinked future assessments, approve the replacement.');
   state.assessments=state.assessments.filter(assessment=>assessment.id!==old.id);
  }
  if(old&&!row.aggregate&&!isDatedAssessment(row)){if(groupId)old.groupId=groupId;continue;} // supplementary omissions never erase confirmed facts
  if(row.start&&row.end&&(localParts(Date.parse(row.start),state.profile.timezone).date!==row.dueDate||localParts(Date.parse(row.end)-1,state.profile.timezone).date!==row.dueDate))throw new ServiceError('INVALID_DATE','Assessment times must belong to the reviewed deadline date.');
  if(isDatedAssessment(row)){
   if(priorFact?.aggregate&&(priorFact.completions?.length||state.assessments.some(row=>row.groupId===priorFact.id)||state.academicActivities?.some(row=>row.groupId===priorFact.id||row.parentTitle===priorFact.title)))throw new ServiceError('HISTORY_PROTECTED',row.title+': keep this group and its components, or reorganize them in Courses first.');
   if(old&&updatedAssessments.has(old.id))throw new ServiceError('CONFLICT','More than one reviewed row updates the same assessment.');
   if(old)updatedAssessments.add(old.id);
   const status=row.deadlineStatus==='tentative'?'tentative':row.deadlineStatus==='stated'?'stated':undefined;
   const change=old&&(old.dueDate!==row.dueDate||old.weightPercent!==row.weightPercent||row.start&&row.start!==old.start||row.end&&row.end!==old.end||
     status&&(status==='tentative')!==(old.deadlineStatus==='tentative'));
   if(change&&!row.replace)throw new ServiceError('CONFLICT',`${row.title}: existing ${old.dueDate}, ${old.weightPercent}%; proposed ${row.dueDate}, ${row.weightPercent}%. Explicitly approve this replacement.`);
   if(change&&(old.dueDate<state.today||old.gradePercent!==null||state.sessions.some(s=>s.assessmentId===old.id&&(s.status!=='planned'||s.date<state.today))))throw new ServiceError('HISTORY_PROTECTED',`${row.title} has historical work. Preserve it and make a targeted reviewed edit instead.`);
   if(old){Object.assign(old,{title:row.title,dueDate:row.dueDate,weightPercent:row.weightPercent,groupId:groupId??old.groupId,evidence:row.evidence??old.evidence,submission:row.submission??old.submission,...(status?{deadlineStatus:status}:{})});if(row.start&&row.end)Object.assign(old,{start:row.start,end:row.end});else if(old.start&&old.dueDate!==localParts(Date.parse(old.start),state.profile.timezone).date){delete old.start;delete old.end;}}
   else{const a:Assessment={id:priorFact?.id||randomUUID(),courseId:course.id,remainingCorrection:priorFact?.remainingCorrection,workload:priorFact?.workload,estimatedStudyMinutes:priorFact?.estimatedStudyMinutes,title:row.title,dueDate:row.dueDate,weightPercent:row.weightPercent,gradePercent:null,groupId,evidence:row.evidence,submission:row.submission,...(status?{deadlineStatus:status}:{}),...(row.start&&row.end?{start:row.start,end:row.end}:{})};state.assessments.push(a);assessmentCount++;}
   state.academicActivities=(state.academicActivities||[]).filter(a=>a.id!==priorFact?.id);
  }else{
   const fact:AcademicActivity={id:row.aggregate?groupIds.get(key(row.title))!:randomUUID(),courseId:course.id,kind:'assessment',title:row.title,optional:true,optionalAssessment:row.optional,confirmed:false,informational:row.informational,parentTitle:row.parentTitle,groupId,flexible:row.flexible,deadlineStatus:row.deadlineStatus??(row.dueDate?'stated':undefined),relativeDeadline:row.relativeDeadline,dueDate:row.dueDate,start:row.start,end:row.end,weightPercent:row.weightPercent,aggregate:row.aggregate,evidence:row.evidence,quality:row.quality,submission:row.submission};
   const previous=priorFact;
   if(previous){if((previous.dueDate!==fact.dueDate||fact.start!==undefined&&(previous.start!==fact.start||previous.end!==fact.end)||previous.weightPercent!==fact.weightPercent||!!previous.aggregate!==!!fact.aggregate||!!previous.informational!==!!fact.informational||row.flexible&&JSON.stringify(previous.flexible)!==JSON.stringify(row.flexible))&&!row.replace)throw new ServiceError('CONFLICT',`${row.title}: explicitly approve updating this incomplete grading fact.`);Object.assign(previous,{...fact,id:previous.id,groupId:groupId??previous.groupId,start:fact.start??(fact.dueDate===previous.dueDate?previous.start:undefined),end:fact.end??(fact.dueDate===previous.dueDate?previous.end:undefined),flexible:fact.flexible??previous.flexible});}
   else{(state.academicActivities||=[]).push(fact);activityCount++;}
  }
 }
 for(const row of (draft.activities||[]).filter(a=>a.include!==false)){
  const {include,existingId,replace,id,...fields}=row;
  const previous=existingId?requireRecord(state.academicActivities?.find(a=>a.id===existingId&&a.courseId===course!.id),'Existing activity'):state.academicActivities?.find(a=>a.courseId===course!.id&&a.kind===row.kind&&key(a.title)===key(row.title)&&a.section===row.section);
  const activity:AcademicActivity={...fields,contactId:fields.contactId?resolvedContactIds.get(fields.contactId):undefined,id:previous?.id||randomUUID(),courseId:course.id};
  validateActivity(state,activity);
  if(previous){
   if(updatedActivities.has(previous.id)||previous.kind!==row.kind)throw new ServiceError('CONFLICT','Activities must update a single existing record of the same kind.');
   updatedActivities.add(previous.id);
   if(activity.contactId)previous.contactId=activity.contactId;
   const current=seriesAt(previous,state.today);
   if(current.confirmed&&!current.optional&&!activity.confirmed&&!activity.optional)continue;
   if(JSON.stringify(current.schedule)!==JSON.stringify(activity.schedule)||current.location!==activity.location||current.confirmed!==activity.confirmed||current.optional!==activity.optional){
    if(!replace)throw new ServiceError('CONFLICT',`${activity.title}: schedule or location differs. Review and explicitly approve the change.`);
    previous.changes=[...(previous.changes||[]),{from:state.today,patch:{title:activity.title,optional:activity.optional,confirmed:activity.confirmed,section:activity.section,person:activity.person,appointmentOnly:activity.appointmentOnly,...(activity.schedule?{schedule:activity.schedule}:{}),...(activity.location?{location:activity.location}:{})}}];
    validateActivity(state,seriesAt(previous,state.today));
   }
  }else{(state.academicActivities||=[]).push(activity);activityCount++;}
 }
 for(const row of draft.exceptions||[]){
  if(row.startDate<state.semester.start||row.endDate>state.semester.end)throw new ServiceError('INVALID_DATE','Review exceptions outside the selected semester.');
  if(!state.academicExceptions?.some(e=>e.courseId===course!.id&&e.startDate===row.startDate&&e.endDate===row.endDate&&e.title===row.title))(state.academicExceptions||=[]).push({...row,id:randomUUID(),courseId:course.id});
 }
 validateClassConflicts(state);
 const document={id:randomUUID(),courseId:course.id,title:input.filename.replace(/\.(?:pdf|docx|txt)$/i,''),filename:input.filename,size,uploadedAt:new Date().toISOString(),blob,knowledge:draft.knowledge?.filter(f=>f.include!==false)};state.documents.push(document);
 (state.syllabusImports||=[]).push({key:input.importKey,courseId:course.id,documentId:document.id});
 if(!options?.skipPreview){
  previewAfterEdit(state,'Reviewed syllabus saved: fit study around confirmed classes',
   state.profile.studyPlanning?.mode === 'flexible' ? {} :
     {repairDates:changedBlockDates(state,protectedBefore,protectedBlocks(state))});
 }
 return {courseId:course.id,documentId:document.id,assessments:assessmentCount,activities:activityCount,reused:false};
}
export function syllabusServices(store:Store):Pick<ApplicationServices,'confirmSyllabus'>{return {
 async confirmSyllabus(raw){
  const input=confirmSyllabusSchema.parse(raw),bytes=syllabusBytes({filename:input.filename,pdfBase64:input.pdfBase64});
  if(input.semesterId!==store.read().semester.id)throw new ServiceError('SEMESTER_CHANGED','This review belongs to another semester.');
  if(syllabusKey(bytes)!==input.importKey)throw new ServiceError('INVALID_INPUT','Source file does not match this review. Extract it again.');
  const existing=store.read().syllabusImports?.find(r=>r.key===input.importKey);
  if(existing){if(input.courseId&&existing.courseId!==input.courseId)throw new ServiceError('CONFLICT','This document was already imported into a different course.');return {courseId:existing.courseId,documentId:existing.documentId,assessments:0,activities:0,reused:true};}
  const blob=randomUUID();await mkdir(store.uploadDirectory,{recursive:true});await writeFile(resolve(store.uploadDirectory,blob),bytes);
  try{const result=await store.mutate(state=>saveReviewIntoState(state,input,blob,bytes.length));if(result.reused)await unlink(resolve(store.uploadDirectory,blob)).catch(()=>{});return result;}
  catch(error){await unlink(resolve(store.uploadDirectory,blob)).catch(()=>{});throw error;}
 }
};}
