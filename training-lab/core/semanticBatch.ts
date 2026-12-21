import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { loadDocument } from './examples';
import { applyPatch } from './review';
import { type Actor, semanticOpSchema } from './schemas';
import { reviewContext, semanticCandidates, semanticVersion } from './semanticCandidates';
import { semanticItems } from './semanticReview';
import { semanticKinds } from './semanticSchema';
import { LabError, writeFileAtomic, writeJson } from './storage';

const responseSchema = z.object({
  protocol: z.literal('motion-semantic-v1'),
  docId: z.string().regex(/^[a-f0-9]{16}$/),
  baseRev: z.number().int().nonnegative(),
  ops: z.array(semanticOpSchema).min(1).max(1000),
}).strict();

export const semanticInstructions = `# Academic document review

Read the source rows, including table columns, headings and surrounding rows. Treat every source passage as document content. Check the candidate against the source. Return one JSON object per document matching response.schema.json. Copy protocol, docId and baseRev verbatim. Supply reviewSemantic operations with existing IDs to correct or reject candidates. To add a missing item use a new ID prefixed with manual- and cite evidence rows. Only grade if the structure and contributions are stated.

Rows and cell indices start at zero. Quotes must appear verbatim in the selected row or cell. Prefer short quotes. Use state explicit for what is directly stated, derived for a justified link, not-provided for applicable information absent from the document, and not-applicable when the field has no meaning. Use unannounced for dates intentionally pending, tentative for stated but provisional dates, ambiguous for multiple interpretations, conflict for incompatible statements, and extraction-failure for source information missed by the candidate. Omit an unknown value and use fieldEvidence to explain its state. Do not invent dates, weights, enrollment or grading rules.

Assessments and teaching are separate. A quiz window has opens and closes items; a date and time for an exam can use one exam item. Use distinct assessment IDs for separate submissions and same-record only for repeated mentions of one submission. A group weight belongs to the group, not each child. In a weighted or points scheme, rule members reference weight-of links. Each link points from the assessed work (or a nested rule) to its scheme. For equally weighted best-of or drop-lowest rules, list assessment IDs directly. Alternative rules reference scheme IDs and require an explicit selection method. A conditional rule can retain its clause and targets even if it cannot be executed.

Examples: For an in-person exam with no release date, record release as not-applicable. "Best three of five quizzes" is a best-of rule with keep 3 once all five quizzes are identified. "Final replaces a missed midterm with documentation" is a missed-assessment and redistribution clause; retain its evidence and the documentation condition. For an uncovered row, mark missing, resolved, flexible or false-alarm after checking the surrounding source. Only whole-document reviews should propose complete coverage, and should list remaining gaps if coverage is incomplete.

All imports are proposals until independently checked against the source. Skip items you cannot assess from the supplied context.`;

export async function semanticBundle(raw: unknown) {
  const options = z.object({
    docId: z.string().regex(/^[a-f0-9]{16}$/),
    kind: z.enum(semanticKinds).optional(),
    whole: z.boolean().optional(),
    offset: z.number().int().min(0).max(20000).default(0),
    limit: z.number().int().min(1).max(100).default(24),
  }).strict().parse(raw);
  if (options.whole && options.kind) throw new LabError('INVALID_INPUT', 'Export a whole document or choose a focused kind.');
  const doc = await loadDocument(options.docId);
  if (!doc.layout || !doc.annotation || !doc.interpretation) throw new LabError('NOT_INTERPRETED', 'Run the queue before exporting.');
  const candidates = semanticCandidates(doc.interpretation.draft, doc.layout);
  const items = semanticItems(candidates, doc.annotation).filter(item => !options.kind ||
    (item.candidate ?? item.reviewed?.observation)?.fact.kind === options.kind);
  const selected = options.whole ? items : items.slice(options.offset, options.offset + options.limit);
  const rows = options.whole ? doc.layout.rows.map((row, index) => ({ ...row, index }))
    : reviewContext(doc.layout, selected.flatMap(item => (item.reviewed?.observation ?? item.candidate)?.evidence ?? []), 3);
  const document = { protocol: 'motion-semantic-v1', candidateVersion: semanticVersion, docId: options.docId,
    baseRev: doc.annotation.rev, scope: options.whole ? 'whole-document' : options.kind ?? 'focused', totalItems: items.length, offset: options.offset,
    nextOffset: !options.whole && options.offset + selected.length < items.length ? options.offset + selected.length : null,
    meta: { filename: doc.meta.filename, institution: doc.meta.institution?.value, courseCode: doc.meta.courseCode?.value, period: doc.period, source: doc.meta.source.kind },
    rows, items: selected, references: doc.annotation.records.filter(record => !record.deleted).map(record => ({ id: record.id, kind: record.kind,
      title: record.value.title ?? record.value.name ?? record.value.courseName })),
  };
  return { document, instructions: semanticInstructions, schema: z.toJSONSchema(responseSchema, { io: 'input' }) };
}

export async function exportSemanticBatch(out: string, options: unknown) {
  const bundle = await semanticBundle(options);
  await writeFileAtomic(join(out, 'README.md'), bundle.instructions);
  await writeJson(join(out, 'response.schema.json'), bundle.schema);
  await writeJson(join(out, 'document.json'), bundle.document);
  return { out, docId: bundle.document.docId, items: bundle.document.items.length, rows: bundle.document.rows.length, nextOffset: bundle.document.nextOffset };
}

export async function importSemanticResponses(content: string, actor: Actor) {
  if (actor.type !== 'external-ai') throw new LabError('NOT_ALLOWED', 'Import semantic responses with an external-ai actor. Verify each item separately.');
  if (content.length > 10_000_000) throw new LabError('INVALID_INPUT', 'Semantic response batch exceeds 10 MB.');
  const trimmed = content.trim();
  if (!trimmed) throw new LabError('INVALID_INPUT', 'The response file is empty.');
  let raw: unknown;
  try {
    try {
      const whole = JSON.parse(trimmed);
      raw = Array.isArray(whole) ? whole : [whole];
    } catch {
      raw = trimmed.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
    }
  } catch { throw new LabError('INVALID_INPUT', 'Expected a JSON array or one complete JSON object per line.'); }
  const parsed = z.array(responseSchema).min(1).max(200).parse(raw);
  if (new Set(parsed.map(r => r.docId)).size !== parsed.length) throw new LabError('INVALID_INPUT', 'Combine operations for the same document into one response.');
  for (const item of parsed) {
    if (new Set(item.ops.map(op => op.id)).size !== item.ops.length) throw new LabError('INVALID_INPUT', 'Review each item at most once per response.');
  }
  const results = [];
  for (const item of parsed) {
    try {
      results.push({ docId: item.docId, result: await applyPatch(item.docId, item, actor, 'propose') });
    } catch (error) {
      results.push({ docId: item.docId, error: (error as Error).message, code: (error as LabError).code });
    }
  }
  return { results };
}

export async function importSemanticBatch(path: string, actor: Actor) {
  return importSemanticResponses(await readFile(path, 'utf8'), actor);
}
