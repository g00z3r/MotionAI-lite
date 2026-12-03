import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import type { StudentContext, SyllabusImport, SyllabusResult } from '../../../shared/types';
import { extractPdfLayout, pdfBytes } from './pdfLayout';
import { interpretSyllabus } from './syllabusInterpreter';
import type { SyllabusDraft } from '../../../shared/types';
import { interpretSyllabusAI } from './syllabusAI';
import { extractDocumentKnowledge } from './documentIntelligence';
import { checkInferenceCancellation } from '../../ai/runtime';

// Nullable local review draft; unknown academic facts remain null.
const extractionSchema = z.object({
  courseName: z.string().nullable(),
  courseCode: z.string().nullable(),
  assessments: z.array(z.object({
    title: z.string(), dueDate: z.string().nullable(), weightPercent: z.number().nullable(),
  }).strict()),
  warnings: z.array(z.string()),
}).strict();
export const validatedSchema = extractionSchema.extend({
  courseName: z.string().trim().min(1).max(100).nullable(),
  courseCode: z.string().trim().min(1).max(30).nullable(),
  assessments: z.array(z.object({
    title: z.string().trim().min(1).max(150),
    dueDate: z.iso.date().nullable(),
    weightPercent: z.number().min(0).max(100).nullable(),
  }).strict()).max(150),
  warnings: z.array(z.string().max(1000)).max(100),
});

export async function extractPdfText(input: SyllabusImport): Promise<string> { return (await extractPdfLayout(input)).text; }
export async function importSyllabus(input:SyllabusImport,state:StudentContext):Promise<SyllabusResult>{
 const layout=await extractPdfLayout(input);let draft=interpretSyllabus(layout,state);
 const inferenceStarted=performance.now();
 let ai: {used:boolean;tasks:number;cached?:boolean;detail?:string;milliseconds?:number;partial?:boolean}={used:false,tasks:0};
 try { const result=await interpretSyllabusAI(layout,state,draft);draft=result.draft;ai={used:true,tasks:result.tasks,cached:result.cached,partial:result.partial}; }
 catch(error){ai.detail=error instanceof Error?error.message:'Local inference failed';draft.warnings.push('Local AI interpretation unavailable; this is a deterministic extraction. Review the source carefully.');}
 checkInferenceCancellation();
 if(ai.used)try { const knowledge=await extractDocumentKnowledge(layout);draft.knowledge=knowledge.facts;ai.tasks+=knowledge.tasks; } catch(error) { checkInferenceCancellation();draft.warnings.push('Additional requirements could not be interpreted; inspect the full source text.'); }
 // A course-wide exception suppresses every class in that course. An individual
 // lab/tutorial cancellation must remain a source note until its series is chosen.
 draft.exceptions=draft.exceptions?.filter(exception=>{
   const source=(exception.evidence||[]).map(e=>e.text).join(' ');
   const individual=/\b(?:lab|tutorial|seminar|lecture|section)\b/i.test(source)&&!/\b(?:all classes|no classes|reading week|reading break|teaching break)\b/i.test(source);
   if(individual)draft.warnings.push(`${exception.title}: select the affected recurring activity and edit one occurrence; this source will not cancel every class.`);
   return !individual;
 });
 ai.milliseconds=Math.round(performance.now()-inferenceStarted);
 return {...syllabusResult(draft,state),text:layout.text,importKey:syllabusKey(pdfBytes(input)),sourceRevision:state.revision,semesterId:state.semester.id,clockKey:state.clock?.key,extraction:{pages:layout.pages,rows:layout.rows.length,tables:layout.tables,milliseconds:layout.milliseconds,ai}};
}
export const syllabusKey=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

export function syllabusResult(draft: SyllabusDraft, state: StudentContext): SyllabusResult {
  const warnings = [...draft.warnings, 'Preview only: review and confirm before saving. Defaults: target 85%, difficulty/confidence 3/5; saving a new course creates a 240-minute weekly study goal.'];
  if (!draft.courseName) warnings.push('Course name is missing; enter it before saving.');
  if (!draft.courseCode) warnings.push('Course code is missing; enter it before saving.');
  if (!draft.assessments.length) warnings.push('No assessments found. Add assessments through Courses & assignments.');
  for (const a of draft.assessments) {
    if (a.dueDate === null) warnings.push(`${a.title}: deadline missing or ambiguous; keep it undated, correct it or exclude it.`);
    if (a.weightPercent === null) warnings.push(`${a.title}: individual grade weight missing; it can be kept as an incomplete academic fact.`);
    if (a.dueDate && (a.dueDate < state.semester.start || a.dueDate > state.semester.end)) warnings.push(`${a.title}: ${a.dueDate} is outside the active semester (${state.semester.start} to ${state.semester.end}). Select the matching semester; do not silently move the deadline.`);
  }
  const total = draft.assessments.reduce((sum, a) => sum + (a.weightPercent ?? 0), 0);
  if (Math.abs(total - 100) > 0.01) warnings.push(`Known grade weights total ${total}%; review the grading scheme (no weights have been normalized).`);
  const course = { id: randomUUID(), name: draft.courseName ?? '', code: draft.courseCode ?? '', color: '#8170d9', difficulty: 3, confidence: 3, currentGrade: 0, targetGrade: 85 };
  return { course, source: 'local', text: '', warnings, draft,
    assessments: draft.assessments.flatMap(a => a.dueDate !== null && a.weightPercent !== null ? [{ id: randomUUID(), courseId: course.id, title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent, gradePercent: null }] : []),
  };
}
