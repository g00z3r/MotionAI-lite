// Imports the repository's earlier hand annotations (evaluation fixtures) as
// independent `legacy-fixture` checks on matching records. They never verify a
// label alone; they can corroborate a verifying reviewer (independent validation).
import { readFile } from 'node:fs/promises';
import { syllabusExpected, syllabusStructures } from '../../evaluation/syllabus-expected';
import { interpretationCorpus } from '../../evaluation/interpretation-corpus';
import { listDocIds, readAnnotation, readMeta } from './corpus';
import { applyPatch } from './review';
import type { RecordValue, ReviewOp } from './schemas';
import { exists, sha256 } from './storage';

interface Expectation { source: string; path: string; pattern: string; values: RecordValue; group?: boolean }

function expectations(): Expectation[] {
  const out: Expectation[] = [];
  for (const [id, item] of Object.entries(syllabusExpected)) {
    const path = `data/syllabus-corpus/${id}.pdf`;
    for (const a of item.assessments) out.push({ source: 'syllabus-expected', path, pattern: a.pattern, values: { dueDate: a.date, weightPercent: a.weight } });
    for (const g of syllabusStructures[id]?.groups ?? []) out.push({ source: 'syllabus-structures', path, pattern: g.pattern, group: true, values: { weightPercent: g.weight } });
  }
  for (const item of interpretationCorpus) {
    if (!item.filePath) continue;
    for (const a of item.expectedAssessments) {
      const values: RecordValue = {};
      if (a.dueDate !== undefined) values.dueDate = a.dueDate;
      if (a.weightPercent !== undefined) values.weightPercent = a.weightPercent;
      if (Object.keys(values).length) out.push({ source: 'interpretation-corpus', path: item.filePath, pattern: a.titlePattern, values, group: a.aggregate });
    }
  }
  return out;
}

export async function importLegacyFixtures() {
  const bySha = new Map<string, string>();
  for (const docId of await listDocIds()) { try { bySha.set((await readMeta(docId)).sha256, docId); } catch { /* skip */ } }
  const report: { docId: string; path: string; checks: number; unmatched: string[] }[] = [];
  const missingFiles = new Set<string>();
  const grouped = new Map<string, Expectation[]>();
  for (const e of expectations()) grouped.set(e.path, [...(grouped.get(e.path) ?? []), e]);
  for (const [path, items] of grouped) {
    if (!await exists(path)) { missingFiles.add(path); continue; }
    const docId = bySha.get(sha256(await readFile(path)));
    if (!docId) { missingFiles.add(`${path} (not imported into the Lab)`); continue; }
    const annotation = await readAnnotation(docId);
    if (!annotation) continue;
    const ops: ReviewOp[] = [], unmatched: string[] = [];
    for (const e of items) {
      let pattern: RegExp;
      try { pattern = new RegExp(e.pattern, 'i'); } catch { continue; }
      const record = annotation.records.find(r => !r.deleted && (e.group ? r.kind === 'group' : r.kind === 'assessment' || r.kind === 'group') && pattern.test(String(r.value.title ?? '')));
      const note = `${e.source} /${e.pattern}/`;
      const already = record?.checks?.some(c => c.actor.type === 'legacy-fixture' && c.note === note);
      if (record && !already) {
        const values = record.kind === 'group' ? { weightPercent: e.values.weightPercent ?? null } : e.values;
        ops.push({ op: 'addCheck', recordId: record.id, values, note });
      } else if (!record) unmatched.push(`/${e.pattern}/ ${JSON.stringify(e.values)}`);
    }
    if (unmatched.length && !annotation.flags.some(f => f.note.startsWith('Legacy fixture'))) {
      ops.push({ op: 'flagDocument', note: `Legacy fixture expects record(s) not present in the interpretation (possible omissions): ${unmatched.join('; ')}`.slice(0, 2000) });
    }
    if (ops.length) await applyPatch(docId, { ops }, { type: 'legacy-fixture', id: 'evaluation-fixtures' });
    report.push({ docId, path, checks: ops.filter(o => o.op === 'addCheck').length, unmatched });
  }
  return { documents: report.length, report, missingFiles: [...missingFiles] };
}
