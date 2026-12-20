// Converts an interpreter SyllabusDraft into reviewable records (and back into
// comparable records for evaluation). One conversion is shared by review,
// datasets and evaluation so they cannot drift apart.
import type { SourceEvidence, SyllabusDraft } from '../../shared/types';
import { academicTitleKey } from '../../shared/syllabusReview';
import { recordFields, type Actor, type AnnotatedRecord, type LabEvidence, type RecordKind, type RecordValue } from './schemas';
import { stableHash } from './storage';

export interface LayoutRowRef { page: number; text: string; box?: { x: number; y: number; width: number; height: number }; locator?: string }

export function evidenceRowIndex(evidence: SourceEvidence, rows: LayoutRowRef[]) {
  const index = rows.findIndex(row => row.page === evidence.page && (evidence.locator ? row.locator === evidence.locator
    : evidence.box && row.box ? Math.abs(row.box.x - evidence.box.x) < 0.5 && Math.abs(row.box.y - evidence.box.y) < 0.5 : row.text === evidence.text));
  return index < 0 ? undefined : index;
}

const toEvidence = (items: SourceEvidence[] | undefined, rows: LayoutRowRef[]): LabEvidence[] =>
  (items ?? []).slice(0, 30).map(e => {
    const rowIndex = evidenceRowIndex(e, rows);
    return { page: e.page, text: e.text.slice(0, 6000), method: e.method, ...(e.heading ? { heading: e.heading.slice(0, 300) } : {}),
      ...(e.locator ? { locator: e.locator.slice(0, 160) } : {}), ...(e.box ? { box: e.box } : {}), ...(rowIndex !== undefined ? { rowIndex } : {}) };
  });

export interface DraftRecord { id: string; kind: RecordKind; value: RecordValue; evidence: LabEvidence[]; parentRecordId: string | null; confidence?: number }

const confidence: Record<string, number> = { confident: 0.9, uncertain: 0.5, conflicting: 0.3, missing: 0.2, selection: 0.4 };

/** Deterministic conversion: record ids are positional within the draft. */
export function draftRecords(draft: SyllabusDraft, rows: LayoutRowRef[] = []): DraftRecord[] {
  const out: DraftRecord[] = [];
  const included = <T extends { include?: boolean }>(items: T[] | undefined) => (items ?? []).filter(i => i.include !== false);
  out.push({ id: 'identity', kind: 'identity', parentRecordId: null, evidence: toEvidence(draft.details?.evidence, rows),
    value: { courseCode: draft.courseCode, courseName: draft.courseName, term: draft.details?.term ?? null } });
  const groupIds = new Map<string, string>();
  // Indices are positions in draft.assessments (as resolution tasks use them); excluded rows are skipped.
  const assessments = draft.assessments;
  assessments.forEach((a, index) => {
    if (!a.aggregate || a.include === false) return;
    const id = `group-${index}`;
    groupIds.set(academicTitleKey(a.title), id);
    out.push({ id, kind: 'group', parentRecordId: null, evidence: toEvidence(a.evidence, rows), confidence: a.quality ? confidence[a.quality.status] : undefined,
      value: { title: a.title, weightPercent: a.weightPercent, count: a.flexible?.count ?? null, itemWeight: a.flexible?.itemWeight ?? null } });
  });
  assessments.forEach((a, index) => {
    if (a.aggregate || a.include === false) return;
    out.push({ id: `assessment-${index}`, kind: 'assessment', evidence: toEvidence(a.evidence, rows), confidence: a.quality ? confidence[a.quality.status] : undefined,
      parentRecordId: a.parentTitle ? groupIds.get(academicTitleKey(a.parentTitle)) ?? null : null,
      value: { title: a.title, dueDate: a.dueDate, releaseDate: a.releaseDate ?? null, weightPercent: a.weightPercent, deadlineStatus: a.deadlineStatus ?? null, optional: !!a.optional } });
  });
  const policy = draft.details?.gradingPolicy;
  if (policy) out.push({ id: 'grading-policy', kind: 'gradingPolicy', parentRecordId: null, evidence: toEvidence(policy.evidence, rows),
    value: { mode: policy.mode, executable: policy.executable, selection: policy.selection ?? null, schemeCount: policy.schemes?.length ?? 0 } });
  // No explicit policy: mirror shared/gradingEngine.ts, which treats a missing mode as weighted and
  // computes it from the item weights (executable); pass/fail and informational are not executable.
  else { const mode = draft.details?.gradingMode ?? 'weighted'; out.push({ id: 'grading-policy', kind: 'gradingPolicy', parentRecordId: null, evidence: [],
    value: { mode, executable: mode === 'weighted', selection: null, schemeCount: 0 } }); }
  (draft.details?.people ?? []).forEach((p, index) => out.push({ id: `contact-${index}`, kind: 'contact', parentRecordId: null, evidence: toEvidence(p.evidence, rows),
    value: { name: p.name ?? null, role: p.role ?? null, email: p.email ?? null, office: p.office ?? null } }));
  included(draft.activities).forEach((a, index) => out.push({ id: `activity-${index}`, kind: 'activity', parentRecordId: null, evidence: toEvidence(a.evidence, rows),
    confidence: a.quality ? confidence[a.quality.status] : undefined,
    value: { kind: a.kind, title: a.title, weekdays: a.schedule?.weekdays ?? [], startTime: a.schedule?.startTime ?? null, endTime: a.schedule?.endTime ?? null,
      startDate: a.schedule?.startDate ?? null, endDate: a.schedule?.endDate ?? null, location: a.location ?? null } }));
  (draft.exceptions ?? []).forEach((e, index) => out.push({ id: `exception-${index}`, kind: 'exception', parentRecordId: null, evidence: toEvidence(e.evidence, rows),
    value: { title: e.title, startDate: e.startDate, endDate: e.endDate, kind: e.kind ?? null } }));
  return out;
}

export const valueHash = (record: Pick<AnnotatedRecord, 'value' | 'deleted' | 'parentRecordId'>) =>
  stableHash({ value: record.value, deleted: record.deleted?.reason ?? null, parent: record.parentRecordId ?? null }).slice(0, 16);

export function proposalRecords(draft: SyllabusDraft, rows: LayoutRowRef[], actor: Actor): AnnotatedRecord[] {
  return draftRecords(draft, rows).map(r => ({
    id: r.id, kind: r.kind, origin: 'interpreter', proposed: r.value, value: { ...r.value },
    fields: Object.fromEntries(recordFields[r.kind].map(f => [f, 'pending' as const])),
    evidence: r.evidence, parentRecordId: r.parentRecordId, createdBy: actor, lastEditedBy: actor, verifiedBy: [],
    ...(r.confidence !== undefined ? { confidence: r.confidence } : {}),
  }));
}

// ---------- Comparison helpers ----------

export function normalizeValue(field: string, value: unknown): unknown {
  // An absent deadline status on an undated item means the same as the interpreter's 'unknown'.
  if (field === 'deadlineStatus' && (value === undefined || value === null || value === '')) return 'unknown';
  if (value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim().replace(/\s+/g, ' ');
    if (field === 'title' || field === 'courseName' || field === 'name') return academicTitleKey(trimmed);
    if (field === 'courseCode') return trimmed.toUpperCase().replace(/[\s-]+/g, '');
    if (field === 'email') return trimmed.toLowerCase();
    return trimmed.toLowerCase();
  }
  if (Array.isArray(value)) return [...value].map(v => typeof v === 'string' ? v.toLowerCase() : v).sort();
  return value;
}
export const sameValue = (field: string, a: unknown, b: unknown) =>
  JSON.stringify(normalizeValue(field, a)) === JSON.stringify(normalizeValue(field, b));

const tokens = (s: string) => new Set(academicTitleKey(s).split(/\s+/).filter(Boolean));
function jaccard(a: string, b: string) {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

/** Similarity used to align predicted and gold records of the same kind (0 = no match). */
export function recordSimilarity(kind: RecordKind, a: RecordValue, b: RecordValue): number {
  switch (kind) {
    case 'identity': case 'gradingPolicy': return 1;
    case 'assessment': case 'group': {
      const title = sameValue('title', a.title, b.title) ? 1 : jaccard(String(a.title ?? ''), String(b.title ?? ''));
      const bonus = (a.dueDate && a.dueDate === b.dueDate ? 0.15 : 0) + (a.weightPercent !== null && a.weightPercent === b.weightPercent ? 0.1 : 0);
      return title >= 0.5 ? Math.min(1, title + bonus) : title >= 0.34 && bonus >= 0.15 ? title + bonus : 0;
    }
    case 'contact':
      if (a.email && b.email) return sameValue('email', a.email, b.email) ? 1 : 0;
      return a.name && b.name && jaccard(String(a.name), String(b.name)) >= 0.5 ? 0.8 : 0;
    case 'activity':
      return a.kind === b.kind && sameValue('weekdays', a.weekdays, b.weekdays) && a.startTime === b.startTime ? 1
        : a.kind === b.kind && sameValue('weekdays', a.weekdays, b.weekdays) ? 0.6 : 0;
    case 'exception':
      return a.startDate === b.startDate ? 1 : 0;
  }
}

/** Greedy one-to-one alignment by descending similarity. Deterministic tie-breaking by index. */
export function alignRecords<P extends { kind: RecordKind; value: RecordValue }, G extends { kind: RecordKind; value: RecordValue }>(predicted: P[], gold: G[]) {
  const pairs: { p: number; g: number; s: number }[] = [];
  predicted.forEach((p, i) => gold.forEach((g, j) => {
    if (p.kind !== g.kind) return;
    const s = recordSimilarity(p.kind, p.value, g.value);
    if (s > 0) pairs.push({ p: i, g: j, s });
  }));
  pairs.sort((x, y) => y.s - x.s || x.p - y.p || x.g - y.g);
  const usedP = new Set<number>(), usedG = new Set<number>(), matches: [number, number][] = [];
  for (const pair of pairs) {
    if (usedP.has(pair.p) || usedG.has(pair.g)) continue;
    usedP.add(pair.p); usedG.add(pair.g); matches.push([pair.p, pair.g]);
  }
  return { matches, unmatchedPredicted: predicted.map((_, i) => i).filter(i => !usedP.has(i)), unmatchedGold: gold.map((_, j) => j).filter(j => !usedG.has(j)) };
}
