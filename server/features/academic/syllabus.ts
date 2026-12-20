import { randomUUID, createHash } from 'node:crypto';
import type { StudentContext, SyllabusImport, SyllabusResult } from '../../../shared/types';
import { extractDocumentLayout, syllabusBytes } from './documentLayout';
import { interpretSyllabus } from './syllabusInterpreter';
import type { SyllabusDraft } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { reviewIssues, isDatedAssessment } from '../../../shared/syllabusReview';
import { importerVersion } from '../../../shared/runtime';
import { nextCourseColor } from '../../../shared/studyWorkload';
import { columnsFromHeader, rowEvidence } from './pdfLayout';

export async function importSyllabus(input:SyllabusImport,state:StudentContext):Promise<SyllabusResult>{
 const bytes=syllabusBytes(input);
 const layout=await extractDocumentLayout(input,true).catch(error=>{
   if(input.manual&&error instanceof ServiceError&&['NO_PDF_TEXT','NO_DOCUMENT_TEXT'].includes(error.code))return undefined;
   throw error;
 });
 const sourceRows=layout?.rows.slice(0,5000).map(row=>({...rowEvidence(row),column:row.column,tableHeader:columnsFromHeader(row)?true:undefined}));
 const draft:SyllabusDraft=input.manual?{courseName:null,courseCode:null,assessments:[],warnings:layout?[]:['This file has no readable text. Enter the information from your source.']}:interpretSyllabus(layout!,state,input);
 // A course-wide exception suppresses every class in that course. An individual
 // lab/tutorial cancellation must remain a source note until its series is chosen.
 draft.exceptions=draft.exceptions?.filter(exception=>{
   const source=(exception.evidence||[]).map(e=>e.text).join(' ');
   const individual=/\b(?:lab|tutorial|seminar|lecture|section)\b/i.test(source)&&!/\b(?:all classes|no classes|reading week|reading break|teaching break)\b/i.test(source);
   if(individual)draft.warnings.push(`${exception.title}: select the affected recurring activity and edit one occurrence; this source will not cancel every class.`);
   return !individual;
 });
 return {...syllabusResult(draft,state),text:layout?.text||'',docxPreview:layout?.docxPreview,sourceRows,importKey:syllabusKey(bytes),importerVersion,sourceRevision:state.revision,semesterId:state.semester.id,extraction:layout&&{pages:layout.pages,rows:layout.rows.length,tables:layout.tables,milliseconds:layout.milliseconds}};
}
export const syllabusKey=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

export function syllabusResult(draft: SyllabusDraft, state: StudentContext): SyllabusResult {
  const warnings = [...draft.warnings, ...reviewIssues(draft,state).map(issue=>issue.message)];
  if (!draft.courseName) warnings.push('Course name is missing; enter it before saving.');
  if (!draft.courseCode) warnings.push('Course code is missing; enter it before saving.');
  if (!draft.assessments.length) warnings.push('No assessments found. Add missing assessments below or through Courses & assignments.');
  const course = { id: randomUUID(), name: draft.courseName ?? '', code: draft.courseCode ?? '', color: nextCourseColor(state.courses.map(c => c.color)), difficulty: 3, confidence: 3, currentGrade: 0, targetGrade: 85 };
  return { course, source: 'local', text: '', warnings, draft,
    assessments: draft.assessments.filter(isDatedAssessment).map(a=>({id:randomUUID(),courseId:course.id,title:a.title,dueDate:a.dueDate,weightPercent:a.weightPercent,gradePercent:null})),
  };
}
