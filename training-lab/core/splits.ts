// Leakage-safe document splits. Documents are grouped (union-find) when they
// share a course identity or a document template; whole groups go to one split.
// Assignments are frozen; test groups are locked and never reassigned.
import { fingerprintSimilarity, listDocIds, loadSettings, readMeta } from './corpus';
import { loadDocument } from './examples';
import { dateMentions } from './tasks/dateRole';
import { migrate } from './migrations';
import { LAB_SCHEMA_VERSION, splitNames, splitsSchema, type DocumentMeta, type SplitName, type SplitsFile } from './schemas';
import { labPath, now, readJson, sha256, withLock, writeJson } from './storage';

const splitsPath = () => labPath('splits.json');
export async function readSplits(): Promise<SplitsFile> {
  return splitsSchema.parse(migrate('splits', await readJson(splitsPath(), {
    schemaVersion: LAB_SCHEMA_VERSION, ratios: { train: 0.6, validation: 0.2, test: 0.2 }, groups: {}, docGroup: {}, updatedAt: now(),
  })));
}

const courseKey = (meta: DocumentMeta) => meta.courseCode?.value
  ? `${(meta.institution?.value ?? '').toLowerCase()}|${meta.courseCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '')}` : undefined;

/** Pairs of documents that must share a split, with the reason. */
export function linkDocuments(metas: DocumentMeta[], threshold: number) {
  const links: { a: string; b: string; reason: string }[] = [];
  for (let i = 0; i < metas.length; i++) for (let j = i + 1; j < metas.length; j++) {
    const a = metas[i], b = metas[j];
    if (a.sha256 === b.sha256) links.push({ a: a.docId, b: b.docId, reason: 'identical file' });
    else if (courseKey(a) && courseKey(a) === courseKey(b)) links.push({ a: a.docId, b: b.docId, reason: `same course ${a.courseCode!.value}` });
    else {
      const similarity = fingerprintSimilarity(a.fingerprint, b.fingerprint);
      if (similarity >= threshold) links.push({ a: a.docId, b: b.docId, reason: `template similarity ${similarity.toFixed(2)}` });
    }
  }
  return links;
}

/** Assign every unassigned document. Existing assignments never move. */
export async function assignSplits() {
  const settings = await loadSettings();
  return withLock(async () => {
    const splits = await readSplits();
    const metas: DocumentMeta[] = [];
    for (const id of await listDocIds()) { try { metas.push(await readMeta(id)); } catch { /* skip unreadable */ } }
    const usable = metas.filter(m => m.characteristics?.hasText);
    const parent = new Map(usable.map(m => [m.docId, m.docId]));
    const find = (x: string): string => { const p = parent.get(x)!; if (p === x) return x; const root = find(p); parent.set(x, root); return root; };
    const reasons = new Map<string, string[]>();
    for (const link of linkDocuments(usable, settings.templateThreshold)) {
      const ra = find(link.a), rb = find(link.b);
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
      const root = find(link.a);
      reasons.set(root, [...(reasons.get(root) ?? []), `${link.a}~${link.b}: ${link.reason}`]);
    }
    const clusters = new Map<string, string[]>();
    for (const m of usable) { const root = find(m.docId); clusters.set(root, [...(clusters.get(root) ?? []), m.docId]); }
    // Stratify on two label-free quantities: documents and date mentions found in the layout,
    // so every split can measure the date task (labels and model results are never consulted).
    const dates = new Map<string, number>();
    for (const m of usable) {
      try {
        const doc = await loadDocument(m.docId);
        dates.set(m.docId, doc.layout && doc.period ? dateMentions(doc.layout, doc.period, doc.interpretation?.draft.details?.term ?? m.term?.value).length : 0);
      } catch { dates.set(m.docId, 0); }
    }
    const dateCount = (ids: string[]) => ids.reduce((sum, d) => sum + (dates.get(d) ?? 0), 0);
    const counts: Record<SplitName, number> = { train: 0, validation: 0, test: 0 };
    const dateCounts: Record<SplitName, number> = { train: 0, validation: 0, test: 0 };
    for (const group of Object.values(splits.groups)) { counts[group.split] += group.docIds.length; dateCounts[group.split] += dateCount(group.docIds); }
    const conflicts: string[] = [];
    const fresh: [string, string[]][] = [];
    for (const [root, docIds] of clusters) {
      const existingGroups = [...new Set(docIds.map(d => splits.docGroup[d]).filter(Boolean))];
      const newDocs = docIds.filter(d => !splits.docGroup[d]);
      if (!existingGroups.length) { fresh.push([root, docIds]); continue; }
      // Join the linked group; prefer a locked (test) group so test data never leaks into training.
      const target = existingGroups.find(g => splits.groups[g].locked) ?? existingGroups[0];
      const targetSplits = new Set(existingGroups.map(g => splits.groups[g].split));
      if (targetSplits.size > 1) conflicts.push(`Documents ${docIds.join(', ')} link groups in different splits (${[...targetSplits].join(', ')}). Review with \`lab splits check\`.`);
      for (const d of newDocs) { splits.groups[target].docIds.push(d); splits.docGroup[d] = target; counts[splits.groups[target].split]++; dateCounts[splits.groups[target].split] += dates.get(d) ?? 0; }
      if (newDocs.length) splits.groups[target].reasons = [...splits.groups[target].reasons, ...(reasons.get(root) ?? [])].slice(-50);
    }
    // Deterministic order (most date mentions first, then hash of group id); each group goes to the
    // split with the largest combined relative deficit in documents and date mentions.
    fresh.sort((a, b) => dateCount(b[1]) - dateCount(a[1]) || sha256(a[0]).localeCompare(sha256(b[0])));
    const allDocs = Object.values(counts).reduce((a, b) => a + b, 0) + fresh.reduce((n, [, ids]) => n + ids.length, 0);
    const allDates = Object.values(dateCounts).reduce((a, b) => a + b, 0) + fresh.reduce((n, [, ids]) => n + dateCount(ids), 0);
    for (const [root, docIds] of fresh) {
      const deficit = (s: SplitName) => (splits.ratios[s] * allDocs - counts[s]) / Math.max(1, allDocs) + (splits.ratios[s] * allDates - dateCounts[s]) / Math.max(1, allDates);
      const split = splitNames.map(s => ({ s, deficit: deficit(s) })).sort((a, b) => b.deficit - a.deficit || splitNames.indexOf(a.s) - splitNames.indexOf(b.s))[0].s;
      const id = `g-${root}`;
      splits.groups[id] = { split, locked: split === 'test', docIds: [...docIds].sort(), reasons: reasons.get(root) ?? [] };
      for (const d of docIds) splits.docGroup[d] = id;
      counts[split] += docIds.length;
      dateCounts[split] += dateCount(docIds);
    }
    splits.updatedAt = now();
    await writeJson(splitsPath(), splitsSchema.parse(splits));
    return { counts, dateMentions: dateCounts, groups: Object.keys(splits.groups).length, newGroups: fresh.length, conflicts };
  });
}

export async function splitOf(docId: string): Promise<SplitName | undefined> {
  const splits = await readSplits();
  const group = splits.docGroup[docId];
  return group ? splits.groups[group].split : undefined;
}

/** Report cross-split pairs that look related (same course or similar template). */
export async function checkSplits() {
  const settings = await loadSettings();
  const splits = await readSplits();
  const metas: DocumentMeta[] = [];
  for (const id of Object.keys(splits.docGroup)) { try { metas.push(await readMeta(id)); } catch { /* removed */ } }
  const splitFor = (d: string) => splits.groups[splits.docGroup[d]].split;
  const leaks = linkDocuments(metas, settings.templateThreshold).filter(l => splitFor(l.a) !== splitFor(l.b))
    .map(l => ({ ...l, splitA: splitFor(l.a), splitB: splitFor(l.b) }));
  const nearest = metas.flatMap((a, i) => metas.slice(i + 1).filter(b => splitFor(a.docId) !== splitFor(b.docId))
    .map(b => ({ a: a.docId, b: b.docId, similarity: fingerprintSimilarity(a.fingerprint, b.fingerprint) })))
    .sort((x, y) => y.similarity - x.similarity).slice(0, 5);
  const counts: Record<SplitName, number> = { train: 0, validation: 0, test: 0 };
  for (const g of Object.values(splits.groups)) counts[g.split] += g.docIds.length;
  return { ok: leaks.length === 0, leaks, counts, threshold: settings.templateThreshold, closestCrossSplitPairs: nearest };
}
