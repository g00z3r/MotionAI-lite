// Optional external-review workflow: export unresolved interpretations with
// source evidence; import reviewed responses back as *proposals* only.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { listDocIds } from './corpus';
import { loadDocument } from './examples';
import { applyPatch, type ReviewMode } from './review';
import { actorKey, evidenceSchema, recordFields, recordKinds, recordValueSchema, deleteReasons, type Actor, type ReviewOp } from './schemas';
import { LabError, now, writeFileAtomic, writeJson } from './storage';

export const responseSchema = z.object({
  itemId: z.string().min(1).max(200),
  docId: z.string().min(1).max(40),
  recordId: z.string().max(80).optional(),
  decision: z.enum(['approve', 'correct', 'delete', 'ambiguous', 'add']),
  fields: recordValueSchema.optional(),
  kind: z.enum(recordKinds).optional(),
  value: recordValueSchema.optional(),
  evidence: z.array(evidenceSchema).max(10).optional(),
  deleteReason: z.enum(deleteReasons).optional(),
  reason: z.string().max(2000).optional(),
  confidence: z.number().min(0).max(1).optional(),
}).strict().superRefine((r, ctx) => {
  if (r.decision !== 'add' && !r.recordId) ctx.addIssue({ code: 'custom', message: 'recordId is required unless decision is "add"' });
  if (r.decision === 'correct' && !r.fields) ctx.addIssue({ code: 'custom', message: 'fields are required for "correct"' });
  if (r.decision === 'add' && (!r.kind || !r.value)) ctx.addIssue({ code: 'custom', message: 'kind and value are required for "add"' });
  if (r.decision === 'delete' && !r.deleteReason) ctx.addIssue({ code: 'custom', message: 'deleteReason is required for "delete"' });
});
export type ReviewResponse = z.infer<typeof responseSchema>;

const INSTRUCTIONS = `# Motion Training Lab review batch

Each line of items.jsonl is one unresolved interpretation from an academic document (course outline/syllabus).
Check it against the quoted source evidence and context, then write one JSON object per line to responses.jsonl
that matches response.schema.json.

Decisions:
- approve: the current value is correct for every listed field.
- correct: give only the corrected fields in "fields" (dates as YYYY-MM-DD, weights as numbers, unknown as null).
- delete: the record is not real (deleteReason "fabricated"), repeats another record ("duplicate"), or is in the source but is not a course record of this kind ("irrelevant").
- ambiguous: the source genuinely does not settle it; explain in "reason".
- add: for coverage items, a record the interpreter missed ("kind", "value", optional "evidence").

Rules: use only the provided source text; never guess a date or weight that the source does not state; set
"confidence" honestly. Responses are imported as proposals; a verifying reviewer must still confirm them.
`;

export async function exportBatch(options: { out: string; limit?: number; docIds?: string[] }) {
  const items = [];
  const limit = options.limit ?? 50;
  for (const docId of options.docIds ?? await listDocIds()) {
    if (items.length >= limit) break;
    const doc = await loadDocument(docId);
    const annotation = doc.annotation;
    if (!annotation || annotation.status === 'complete') continue;
    const rows = doc.layout?.rows ?? [];
    const documentInfo = { filename: doc.meta.filename, institution: doc.meta.institution?.value, courseCode: doc.meta.courseCode?.value, term: doc.meta.term?.value, period: doc.period };
    for (const record of annotation.records) {
      if (items.length >= limit) break;
      const pending = Object.entries(record.fields).filter(([, s]) => s === 'pending').map(([f]) => f);
      if (record.deleted || (!pending.length && !record.proposedDeletion)) continue;
      const anchors = record.evidence.map(e => e.rowIndex).filter((i): i is number => i !== undefined);
      const context = [...new Set(anchors.flatMap(i => [i - 2, i - 1, i, i + 1, i + 2]))].filter(i => i >= 0 && i < rows.length).sort((a, b) => a - b)
        .map(i => ({ row: i, page: rows[i].page, heading: rows[i].heading, text: rows[i].text.slice(0, 600) }));
      items.push({
        itemId: `${docId}:${record.id}`, type: 'record', docId, rev: annotation.rev, recordId: record.id, kind: record.kind, fields: recordFields[record.kind],
        currentValue: record.value, interpreterProposal: record.proposed, pendingFields: pending, notes: record.notes ?? {},
        evidence: record.evidence.map(e => ({ page: e.page, text: e.text.slice(0, 1200), box: e.box })), context, documentInfo,
        questions: (doc.interpretation?.resolutionTasks ?? []).filter(t => t.index !== undefined && record.id.endsWith(`-${t.index}`)).map(t => t.question),
      });
    }
    const unreviewedKinds = recordKinds.filter(k => !annotation.coverage[k]);
    if (unreviewedKinds.length && items.length < limit) {
      items.push({
        itemId: `${docId}:coverage`, type: 'coverage', docId, rev: annotation.rev, kindsToCheck: unreviewedKinds, documentInfo,
        currentRecords: annotation.records.filter(r => !r.deleted).map(r => ({ id: r.id, kind: r.kind, value: r.value })),
        sourceText: (doc.layout?.text ?? '').slice(0, 30000), reviewIssues: doc.interpretation?.reviewIssues.map(i => i.message) ?? [],
      });
    }
  }
  const batchId = `batch-${now().replace(/[:.]/g, '-')}`;
  await writeFileAtomic(join(options.out, 'items.jsonl'), items.map(i => JSON.stringify(i)).join('\n') + (items.length ? '\n' : ''));
  await writeFileAtomic(join(options.out, 'README.md'), INSTRUCTIONS);
  await writeJson(join(options.out, 'response.schema.json'), z.toJSONSchema(responseSchema, { io: 'input', unrepresentable: 'any' }));
  await writeJson(join(options.out, 'manifest.json'), { batchId, createdAt: now(), items: items.length, note: 'Contains source text from training documents. Do not publish.' });
  return { batchId, out: options.out, items: items.length };
}

function responseOps(r: ReviewResponse): ReviewOp[] {
  switch (r.decision) {
    case 'approve': return [{ op: 'approveRecord', recordId: r.recordId! }];
    case 'correct': return Object.entries(r.fields!).map(([field, value]) => ({ op: 'correctField', recordId: r.recordId!, field, value }));
    case 'delete': return [{ op: 'deleteRecord', recordId: r.recordId!, reason: r.deleteReason!, ...(r.reason ? { note: r.reason.slice(0, 1000) } : {}) }];
    case 'ambiguous': return Object.keys(r.fields ?? {}).length
      ? Object.keys(r.fields!).map(field => ({ op: 'markAmbiguous', recordId: r.recordId!, field, note: r.reason?.slice(0, 1000) }))
      : [{ op: 'flagDocument', note: `${r.recordId}: ${r.reason ?? 'marked ambiguous'}`.slice(0, 2000) }];
    case 'add': return [{ op: 'addRecord', kind: r.kind!, value: r.value!, evidence: r.evidence ?? [] }];
  }
}

/** Validate every line first; nothing is applied if any line is malformed. */
export async function importBatch(path: string, actor: Actor, mode?: ReviewMode) {
  const text = await readFile(path, 'utf8');
  const raw = text.trim().startsWith('[') ? JSON.parse(text) as unknown[] : text.split('\n').filter(l => l.trim()).map((line, i) => {
    try { return JSON.parse(line) as unknown; } catch { throw new LabError('INVALID_INPUT', `Line ${i + 1} is not valid JSON.`); }
  });
  const errors: string[] = [];
  const responses = raw.flatMap((item, i) => {
    const parsed = responseSchema.safeParse(item);
    if (!parsed.success) { errors.push(`Line ${i + 1}: ${parsed.error.issues.map(x => `${x.path.join('.') || 'response'} ${x.message}`).join('; ')}`); return []; }
    return [parsed.data];
  });
  if (errors.length) throw new LabError('INVALID_INPUT', `Batch rejected; nothing was imported.\n${errors.slice(0, 30).join('\n')}`, { errors });
  const byDoc = new Map<string, ReviewResponse[]>();
  for (const r of responses) byDoc.set(r.docId, [...(byDoc.get(r.docId) ?? []), r]);
  const results = [];
  for (const [docId, items] of byDoc) {
    const applied = [], skipped = [];
    for (const item of items) {
      try { await applyPatch(docId, { ops: responseOps(item) }, actor, mode); applied.push(item.itemId); }
      catch (error) { skipped.push({ itemId: item.itemId, error: (error as Error).message }); }
    }
    results.push({ docId, applied: applied.length, skipped });
  }
  return { actor: actorKey(actor), responses: responses.length, documents: results.length, results };
}
