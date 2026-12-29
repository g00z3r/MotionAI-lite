import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ApplicationServices } from '../../../shared/services';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { defaultCourseStudyMinutes } from '../../../shared/studyWorkload';
import { previewAfterEdit } from './services';
import { confirmedSchoolDates } from './registrarDates';

export function editingServices(store: Store): Pick<ApplicationServices,'updateSemester'|'listSemesters'|'createSemester'|'selectSemester'|'saveCourse'|'saveAssessment'|'saveDocument'|'removeDocument'> {
 const uploadDirectory=store.uploadDirectory;
 return {
  async updateSemester({ schoolDates, ...input }) {
    const dates = await confirmedSchoolDates(schoolDates, input.start, input.end);
    return store.mutate(state => {
      const outside = (start: string, end = start) => start < input.start || end > input.end;
      if (state.assessments.some(row => outside(row.dueDate)) || state.sessions.some(row => outside(row.date)) ||
          state.academicActivities?.some(row => [row.schedule, ...(row.changes ?? []).map(change => change.patch.schedule)]
            .some(range => range && outside(range.startDate, range.endDate))) ||
          state.academicExceptions?.some(row => outside(row.startDate, row.endDate))) {
        throw new ServiceError('INVALID_DATE', 'Dates must include existing assignments and study history.');
      }
      state.semester = { ...state.semester, ...input };
      state.profile.semesterStart = input.start;
      state.profile.semesterEnd = input.end;
      if (dates) state.schoolDates = dates;
      return state.semester;
    });
  },
  async listSemesters(){return store.list();},
  async createSemester({ schoolDates, ...semester }) {
    return store.create(semester, await confirmedSchoolDates(schoolDates, semester.start, semester.end));
  },
  selectSemester:({id})=>store.select(id),
  saveCourse: input=>store.mutate(s=>{
    let course=input.id ? requireRecord(s.courses.find(c=>c.id===input.id),'Course') : undefined;
    if(s.courses.some(other=>other.id!==course?.id&&academicTitleKey(other.code)===academicTitleKey(input.code)))throw new ServiceError('CONFLICT','A course with this code already exists. Open it to edit its details.');
    if(input.details?.delivery)input={...input,details:{...input.details,delivery:deliveryLabel(input.details.delivery)}};
    if(course) Object.assign(course,input); else {course={...input,id:randomUUID(),currentGrade:input.currentGrade??0};s.courses.push(course);s.goals.push({id:randomUUID(),courseId:course.id,targetGrade:course.targetGrade,weeklyMinutes:defaultCourseStudyMinutes});}
    const goal=s.goals.find(g=>g.courseId===course.id);if(goal)goal.targetGrade=course.targetGrade;
    previewAfterEdit(s,'Course profile updated: reconsider difficulty, confidence and grade targets');
    return course;
  }),
  saveAssessment: ({estimatedStudyMinutes,planningKind,preparationDays,...input})=>store.mutate(s=>{
    requireRecord(s.courses.find(c=>c.id===input.courseId),'Course');
    if(input.dueDate<s.semester.start||input.dueDate>s.semester.end)throw new ServiceError('INVALID_DATE','Deadline must be within the semester.');
    let assessment=input.id?requireRecord(s.assessments.find(a=>a.id===input.id),'Assessment'):undefined;
    if(assessment)Object.assign(assessment,input);else{assessment={...input,id:randomUUID(),gradePercent:null};s.assessments.push(assessment);}
    const previousEstimate=assessment.estimatedStudyMinutes;
    if(estimatedStudyMinutes===null)delete assessment.estimatedStudyMinutes;
    else if(estimatedStudyMinutes!==undefined)assessment.estimatedStudyMinutes=estimatedStudyMinutes;
    if(estimatedStudyMinutes!==undefined&&assessment.estimatedStudyMinutes!==previousEstimate)delete assessment.remainingCorrection;
    if(planningKind===null)delete assessment.planningKind;
    else if(planningKind!==undefined)assessment.planningKind=planningKind;
    if(preparationDays===null)delete assessment.preparationDays;
    else if(preparationDays!==undefined)assessment.preparationDays=preparationDays;
    previewAfterEdit(s,'Assessment updated: reconsider upcoming deadline priorities');return assessment;
  }),
  async saveDocument(input){
    const state=store.read();requireRecord(state.courses.find(c=>c.id===input.courseId),'Course');
    const existing=input.id?requireRecord(state.documents.find(d=>d.id===input.id),'Document'):undefined;
    const id=existing?.id||randomUUID();
    if(!existing&&!input.base64)throw new ServiceError('INVALID_INPUT','Choose a file.');
    // Immutable blob IDs make replacement safe if a metadata save fails.
    const blob=input.base64?randomUUID():undefined;
    const bytes=input.base64?Buffer.from(input.base64,'base64'):undefined;
    if(bytes&&bytes.length>10*1024*1024)throw new ServiceError('INVALID_INPUT','Maximum file size is 10 MB.');
    if(blob&&bytes){await mkdir(uploadDirectory,{recursive:true});await writeFile(resolve(uploadDirectory,blob),bytes);}
    try{return await store.mutate(s=>{
      requireRecord(s.courses.find(c=>c.id===input.courseId),'Course');
      const old=input.id?requireRecord(s.documents.find(d=>d.id===input.id),'Document'):undefined;
      const doc={...old,...(bytes?{knowledge:undefined}:{}),id,courseId:input.courseId,title:input.title,filename:input.filename||old!.filename,size:bytes?.length??old!.size,uploadedAt:new Date().toISOString(),blob:blob||(old as typeof old & {blob:string})?.blob};
      if(old)Object.assign(old,doc);else s.documents.push(doc);return doc;
    });}catch(e){if(blob)await unlink(resolve(uploadDirectory,blob)).catch(()=>{});throw e;}
  },
  removeDocument:({id})=>store.mutate(s=>{requireRecord(s.documents.find(d=>d.id===id),'Document');s.documents=s.documents.filter(d=>d.id!==id);return {removed:true};})
 };
}
