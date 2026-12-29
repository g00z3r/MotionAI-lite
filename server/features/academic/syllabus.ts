import { randomUUID, createHash } from 'node:crypto';
import type { DraftAssessment, StudentContext, SyllabusImport, SyllabusResult } from '../../../shared/types';
import { extractDocumentLayout, syllabusBytes } from './documentLayout';
import { interpretSyllabus } from './syllabusInterpreter';
import type { SyllabusDraft } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { academicTitleKey, reviewIssues, isDatedAssessment } from '../../../shared/syllabusReview';
import { importerVersion } from '../../../shared/runtime';
import { nextCourseColor } from '../../../shared/studyWorkload';
import { columnsFromHeader, rowEvidence } from './pdfLayout';
import { syllabusDates } from './syllabusDates';
import { applyHybridSuggestions } from './syllabusHybridSuggestions';
import { assessmentEvidence } from '../../../shared/syllabusResolution';

export const assessmentWindowImporterVersion = `${importerVersion}+assessment-windows.2`;
const assessmentWindowsEnabled = () => process.env.MOTION_SYLLABUS_ASSESSMENT_WINDOWS !== '0';
const dateFirstTestsEnabled = () => process.env.MOTION_SYLLABUS_DATE_FIRST_TESTS !== '0';
const proseDeadlinesEnabled = () => process.env.MOTION_SYLLABUS_PROSE_DEADLINES !== '0';
const hybridSuggestionsEnabled = () => process.env.MOTION_SYLLABUS_HYBRID_SUGGESTIONS !== '0';
const assessmentDetailsEnabled = () => process.env.MOTION_SYLLABUS_ASSESSMENT_DETAILS !== '0';
export const syllabusImporterVersion = (
  useAssessmentWindows = assessmentWindowsEnabled(),
  useDateFirstTests = dateFirstTestsEnabled(),
  useProseDeadlines = proseDeadlinesEnabled(),
  useHybridSuggestions = hybridSuggestionsEnabled(),
  useAssessmentDetails = assessmentDetailsEnabled(),
) =>
  (useAssessmentWindows ? assessmentWindowImporterVersion : importerVersion)
  + (useDateFirstTests ? '+date-first-tests.1' : '')
  + (useProseDeadlines ? '+prose-deadlines.1' : '')
  + (useHybridSuggestions ? '+hybrid-suggestions.2' : '')
  + (useAssessmentDetails ? '+assessment-details.1' : '');

export async function importSyllabus(
  input: SyllabusImport,
  state: StudentContext,
  useAssessmentWindows = assessmentWindowsEnabled(),
  useDateFirstTests = dateFirstTestsEnabled(),
  useProseDeadlines = proseDeadlinesEnabled(),
  useHybridSuggestions = hybridSuggestionsEnabled(),
  useAssessmentDetails = assessmentDetailsEnabled(),
): Promise<SyllabusResult>{
 const bytes=syllabusBytes(input);
 const layout=await extractDocumentLayout(input,true,useAssessmentDetails).catch(error=>{
   if(input.manual&&error instanceof ServiceError&&['NO_PDF_TEXT','NO_DOCUMENT_TEXT'].includes(error.code))return undefined;
   throw error;
 });
 const sourceRows=layout?.rows.slice(0,5000).map(row=>({...rowEvidence(row),column:row.column,tableHeader:columnsFromHeader(row)?true:undefined}));
 const pdf = /\.pdf$/i.test(input.filename);
 const draft:SyllabusDraft=input.manual?{courseName:null,courseCode:null,assessments:[],warnings:layout?[]:['This file has no readable text. Enter the information from your source.']}:interpretSyllabus(layout!,state,input,useAssessmentWindows&&pdf,useDateFirstTests&&pdf,useProseDeadlines&&pdf,useAssessmentDetails);
 if (!input.manual && layout && useHybridSuggestions) {
   applyHybridSuggestions(draft, layout, state);
 }
 for (const assessment of draft.assessments) {
   if (useAssessmentDetails && assessment.evidence?.length) assessment.evidence = assessmentEvidence(assessment);
   const suggestion = deadlineYearSuggestion(assessment, state);
   if (suggestion) assessment.deadlineYearSuggestion = suggestion;
 }
 // A course-wide exception suppresses every class in that course. An individual
 // lab/tutorial cancellation must remain a source note until its series is chosen.
 draft.exceptions=draft.exceptions?.filter(exception=>{
   const source=(exception.evidence||[]).map(e=>e.text).join(' ');
   const individual=/\b(?:lab|tutorial|seminar|lecture|section)\b/i.test(source)&&!/\b(?:all classes|no classes|reading week|reading break|teaching break)\b/i.test(source);
   if(individual)draft.warnings.push(`${exception.title}: select the affected recurring activity and edit one occurrence; this source will not cancel every class.`);
   return !individual;
 });
 return {...syllabusResult(draft,state),text:layout?.text||'',docxPreview:layout?.docxPreview,sourceRows,importKey:syllabusKey(bytes),importerVersion:syllabusImporterVersion(useAssessmentWindows,useDateFirstTests,useProseDeadlines,useHybridSuggestions,useAssessmentDetails),sourceRevision:state.revision,semesterId:state.semester.id,extraction:layout&&{pages:layout.pages,rows:layout.rows.length,tables:layout.tables,milliseconds:layout.milliseconds}};
}
export const syllabusKey=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

function deadlineYearSuggestion(row: DraftAssessment, state: StudentContext): DraftAssessment['deadlineYearSuggestion'] {
  if (row.aggregate || row.dueDate || row.dateOptions?.length || row.deadlineStatus !== 'unknown' ||
      !row.quality?.reasons.includes('Year is unresolved.')) return;
  const evidence = (row.evidence ?? []).flatMap(entry => {
    const match = /^(.+?)\s+(?:is\s+)?(?:due(?:\s+(?:date|on|by))?|deadline)\s*[:–-]?\s*(.+)$/i.exec(entry.text);
    if (!match || academicTitleKey(match[1]) !== academicTitleKey(row.title) ||
        /\b(?:or|if|unless|tentative(?:ly)?|estimated|subject to|week)\b/i.test(entry.text)) return [];
    // Require one date with a named month and no stated year. The shared date
    // parser checks the calendar and rejects a conflicting stated weekday.
    if (!/^\s*(?:[a-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\.?)\s*(?:\(\s*\d+(?:\.\d+)?\s*%\s*\))?\s*[.!]?$/i.test(match[2])) return [];
    const parsed = syllabusDates(match[2], null, state, true);
    return parsed.dates.length === 1 && !parsed.options.length &&
      parsed.reasons.includes('Year comes from the term selected for this review.')
      ? [{ value: parsed.dates[0], entry }] : [];
  });
  if (!evidence.length || new Set(evidence.map(item => item.value)).size !== 1) return;
  return { value: evidence[0].value, evidence: evidence.map(item => item.entry) };
}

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
