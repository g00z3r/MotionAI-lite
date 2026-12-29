// Candidate interpreters. 'motion-deterministic' is the production importer
// itself, so every review, dataset and evaluation reflects shipped behaviour.
// Other extractors (any language) can be benchmarked through 'external'.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { SyllabusDraft } from '../../shared/types';
import { importerVersion } from '../../shared/runtime';
import { resolutionTasks, type ResolutionTask } from '../../shared/syllabusResolution';
import { reviewIssues } from '../../shared/syllabusReview';
import { createSeed } from '../../server/core/seed';
import { assessmentWindowImporterVersion, importSyllabus, syllabusImporterVersion } from '../../server/features/academic/syllabus';
import { loadHybridModels } from '../../server/features/academic/syllabusHybridSuggestions';
import { extractDocumentLayout } from '../../server/features/academic/documentLayout';
import { ServiceError } from '../../server/core/errors';
import type { PdfRow } from '../../server/features/academic/pdfLayout';
import { LAB_SCHEMA_VERSION } from './schemas';
import { LabError, docDir, exists, now, readJson, stableHash } from './storage';

export interface Period { start: string; end: string }
export interface InterpretInput { filename: string; bytes: Buffer; period: Period; sourcePath: string }
export interface InterpretOutput { modelVersions?: string[]; timeZone?: string; draft: SyllabusDraft; reviewIssues: { message: string; blocking?: boolean }[]; resolutionTasks: Pick<ResolutionTask, 'id' | 'field' | 'index' | 'entity' | 'question' | 'required'>[] }
export interface CandidateInterpreter { id: string; version: string; interpret(input: InterpretInput): Promise<InterpretOutput> }

export function studentState(period: Period) {
  const state = createSeed();
  state.semester = { id: 'lab', label: 'Training Lab', start: period.start, end: period.end };
  state.profile.semesterStart = period.start;
  state.profile.semesterEnd = period.end;
  state.today = period.start;
  return state;
}

const slimTasks = (tasks: ResolutionTask[]) => tasks.map(t => ({ id: t.id, field: t.field, index: t.index, entity: t.entity, question: t.question, required: t.required }));

function motionInterpreter(id: string, version: string, useAssessmentWindows: boolean, useDateFirstTests = false, useProseDeadlines = false, useHybridSuggestions = false, useAssessmentDetails = false): CandidateInterpreter {
  return {
    id, version,
    async interpret({ filename, bytes, period }) {
      const state = studentState(period);
      const result = await importSyllabus({ filename, pdfBase64: bytes.toString('base64') }, state, useAssessmentWindows, useDateFirstTests, useProseDeadlines, useHybridSuggestions, useAssessmentDetails);
      const draft = result.draft!;
      const models = useHybridSuggestions ? Object.values(loadHybridModels()).flatMap(model => model ? [model.modelVersion] : []) : [];
      return { draft, modelVersions: models, timeZone: state.profile.timezone, reviewIssues: reviewIssues(draft, state), resolutionTasks: slimTasks(resolutionTasks(draft, period, [], false)) };
    },
  };
}

export const motionDeterministic = motionInterpreter('motion-deterministic', syllabusImporterVersion(true, true, true, true, true), true, true, true, true, true);
const [windows, dateFirst, prose, hybrid, details] = [
  'MOTION_SYLLABUS_ASSESSMENT_WINDOWS', 'MOTION_SYLLABUS_DATE_FIRST_TESTS', 'MOTION_SYLLABUS_PROSE_DEADLINES',
  'MOTION_SYLLABUS_HYBRID_SUGGESTIONS', 'MOTION_SYLLABUS_ASSESSMENT_DETAILS',
].map(flag => process.env[flag] !== '0');
export const motionProduction = motionInterpreter('motion-production', syllabusImporterVersion(), windows, dateFirst, prose, hybrid, details);
const motionBaseline = motionInterpreter('motion-baseline', importerVersion, false);
const motionAssessmentWindows = motionInterpreter('motion-assessment-windows', assessmentWindowImporterVersion, true);
const motionDateFirstTests = motionInterpreter('motion-date-first-tests', syllabusImporterVersion(false, true, false), false, true);
const motionProseDeadlines = motionInterpreter('motion-prose-deadlines', syllabusImporterVersion(false, false, true), false, false, true);
const motionHybridSuggestions = motionInterpreter('motion-hybrid-suggestions', syllabusImporterVersion(false, false, false, true), false, false, false, true);
const motionCombined = motionInterpreter('motion-combined', syllabusImporterVersion(false, false, true, true), false, false, true, true);
const motionCombinedWindows = motionInterpreter('motion-combined-windows', syllabusImporterVersion(true, false, true, true), true, false, true, true);
const motionAssessmentDetails = motionInterpreter('motion-assessment-details', syllabusImporterVersion(true, false, true, true, true), true, false, true, true, true);

/**
 * Any external extractor: LAB_EXTERNAL_INTERPRETER="python my_extractor.py" is run as
 * `<command> <sourcePath> <start> <end>` and must print a SyllabusDraft JSON object.
 */
export function externalInterpreter(command = process.env.LAB_EXTERNAL_INTERPRETER): CandidateInterpreter | undefined {
  if (!command) return undefined;
  const [exe, ...args] = command.split(' ').filter(Boolean);
  return {
    id: 'external', version: process.env.LAB_EXTERNAL_VERSION || stableHash(command).slice(0, 8),
    async interpret({ sourcePath, period }) {
      const { stdout } = await promisify(execFile)(exe, [...args, sourcePath, period.start, period.end], { maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
      const draft = JSON.parse(stdout) as SyllabusDraft;
      if (!draft || !Array.isArray(draft.assessments)) throw new LabError('EXTERNAL_OUTPUT', 'External interpreter did not print a SyllabusDraft.');
      draft.warnings ??= [];
      const state = studentState(period);
      return { draft, reviewIssues: reviewIssues(draft, state), resolutionTasks: slimTasks(resolutionTasks(draft, period, [], false)) };
    },
  };
}

export function getInterpreter(id = 'motion-deterministic'): CandidateInterpreter {
  if (id === 'motion-deterministic') return motionDeterministic;
  if (id === motionProduction.id) return motionProduction;
  if (id === motionAssessmentWindows.id) return motionAssessmentWindows;
  if (id === motionDateFirstTests.id) return motionDateFirstTests;
  if (id === motionProseDeadlines.id) return motionProseDeadlines;
  if (id === motionHybridSuggestions.id) return motionHybridSuggestions;
  if (id === motionCombined.id) return motionCombined;
  if (id === motionCombinedWindows.id) return motionCombinedWindows;
  if (id === motionAssessmentDetails.id) return motionAssessmentDetails;
  const external = id === 'external' ? externalInterpreter() : undefined;
  if (external) return external;
  throw new LabError('UNKNOWN_INTERPRETER', `Unknown interpreter ${id}. Available: motion-deterministic, motion-assessment-windows, motion-date-first-tests, motion-prose-deadlines, motion-hybrid-suggestions, motion-combined, motion-combined-windows, motion-assessment-details${process.env.LAB_EXTERNAL_INTERPRETER ? ', external' : ''}.`);
}

// ---------- Layout snapshot (features + evidence linking) ----------

export interface LayoutCell { text: string; x: number; width: number; y?: number; height?: number; font?: string }
export interface LayoutRow {
  page: number; text: string; box?: { x: number; y: number; width: number; height: number }; heading?: string; method: PdfRow['method'];
  locator?: string; column?: number; furniture?: boolean; pageHeight?: number; originalText?: string;
  cells: LayoutCell[]; tableColumns?: { x: number; role: string }[];
}
export interface LayoutFile { schemaVersion: number; pages: number; tables: number; text: string; rows: LayoutRow[]; extractedAt: string }

export async function extractLayout(filename: string, bytes: Buffer): Promise<LayoutFile | { noText: true; reason: string }> {
  try {
    const layout = await extractDocumentLayout({ filename, pdfBase64: bytes.toString('base64') });
    return {
      schemaVersion: LAB_SCHEMA_VERSION, pages: layout.pages, tables: layout.tables, text: layout.text, extractedAt: now(),
      rows: layout.rows.slice(0, 5000).map(row => ({
        page: row.page, text: row.text, box: row.originalBox ?? row.box, heading: row.heading, method: row.method, locator: row.locator,
        column: row.column, furniture: row.furniture, pageHeight: row.pageHeight, originalText: row.originalText,
        cells: row.cells.map(c => ({ text: c.text, x: c.x, y: c.y, width: c.width, height: c.height, ...(c.font ? { font: c.font } : {}) })),
        ...(row.tableColumns ? { tableColumns: row.tableColumns.map(c => ({ x: c.x, role: c.role })) } : {}),
      })),
    };
  } catch (error) {
    if (error instanceof ServiceError && ['NO_PDF_TEXT', 'NO_DOCUMENT_TEXT'].includes(error.code)) return { noText: true, reason: error.message };
    throw error;
  }
}

export async function readLayout(docId: string): Promise<LayoutFile | undefined> {
  const path = join(docDir(docId), 'layout.json');
  return await exists(path) ? readJson<LayoutFile>(path) : undefined;
}

export interface InterpretationFile extends InterpretOutput {
  schemaVersion: number; interpreter: string; version: string; at: string; period: Period; hash: string; milliseconds: number; heapDeltaMb: number;
}
export const interpretationPath = (docId: string, interpreter: string, version: string) =>
  join(docDir(docId), 'interpretations', `${interpreter}@${version.replace(/[^\w.-]/g, '_')}.json`);
export async function readInterpretation(docId: string, interpreter = motionDeterministic.id, version = motionDeterministic.version): Promise<InterpretationFile | undefined> {
  const path = interpretationPath(docId, interpreter, version);
  return await exists(path) ? readJson<InterpretationFile>(path) : undefined;
}
