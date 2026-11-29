import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { StudentContext, SyllabusImport, SyllabusResult } from '../../../shared/types';
import { ServiceError } from '../../core/errors';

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

export async function extractPdfText(input: SyllabusImport): Promise<string> {
  if (!/\.pdf$/i.test(input.filename) || input.pdfBase64.length > 14000000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(input.pdfBase64.replace(/\s/g, ''))) {
    throw new ServiceError('INVALID_INPUT', 'Choose a valid syllabus PDF under 10 MB.');
  }
  const bytes = Buffer.from(input.pdfBase64, 'base64');
  if (bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-') {
    throw new ServiceError('INVALID_INPUT', 'Choose a valid syllabus PDF under 10 MB.');
  }
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: bytes });
  let text: string;
  try {
    text = (await parser.getText()).text.trim();
  } catch {
    throw new ServiceError('INVALID_PDF', 'Could not read this PDF. Use an unencrypted, text-based syllabus PDF.');
  } finally {
    await parser.destroy().catch(() => undefined);
  }
  if (text.replace(/\s/g, '').length < 40) {
    throw new ServiceError('NO_PDF_TEXT', 'No readable syllabus text found. Scanned PDFs need OCR; upload a text-based PDF or add the course manually.');
  }
  if (text.length > 120000) throw new ServiceError('PDF_TOO_LONG', 'This document is too long. Upload the course syllabus alone (up to 120,000 text characters).');
  return text;
}

export async function importSyllabus(input: SyllabusImport, state: StudentContext): Promise<SyllabusResult> {
  const text = await extractPdfText(input);
  return { ...syllabusResult({courseName:null,courseCode:null,assessments:[],warnings:['Local text extraction only. Enter course and assessment details from the source before saving.']}, state), text };
}

export function syllabusResult(draft: z.infer<typeof validatedSchema>, state: StudentContext): SyllabusResult {
  const warnings = [...draft.warnings, 'Preview only: review and confirm before saving. Defaults: target 85%, difficulty/confidence 3/5; saving a new course creates a 240-minute weekly study goal.'];
  if (!draft.courseName) warnings.push('Course name is missing; enter it before saving.');
  if (!draft.courseCode) warnings.push('Course code is missing; enter it before saving.');
  if (!draft.assessments.length) warnings.push('No assessments found. Add assessments through Courses & assignments.');
  for (const a of draft.assessments) {
    if (a.dueDate === null) warnings.push(`${a.title}: deadline missing or ambiguous; correct or exclude this row before confirmation.`);
    if (a.weightPercent === null) warnings.push(`${a.title}: grade weight missing; correct or exclude this row before confirmation.`);
    if (a.dueDate && (a.dueDate < state.semester.start || a.dueDate > state.semester.end)) warnings.push(`${a.title}: ${a.dueDate} is outside the active semester (${state.semester.start} to ${state.semester.end}). Select the matching semester; do not silently move the deadline.`);
  }
  const total = draft.assessments.reduce((sum, a) => sum + (a.weightPercent ?? 0), 0);
  if (Math.abs(total - 100) > 0.01) warnings.push(`Known grade weights total ${total}%; review the grading scheme (no weights have been normalized).`);
  const course = { id: randomUUID(), name: draft.courseName ?? '', code: draft.courseCode ?? '', color: '#8170d9', difficulty: 3, confidence: 3, currentGrade: 0, targetGrade: 85 };
  return { course, source: 'local', text: '', warnings, draft,
    assessments: draft.assessments.flatMap(a => a.dueDate !== null && a.weightPercent !== null ? [{ id: randomUUID(), courseId: course.id, title: a.title, dueDate: a.dueDate, weightPercent: a.weightPercent, gradePercent: null }] : []),
  };
}
