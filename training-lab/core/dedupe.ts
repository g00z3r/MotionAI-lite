// Strict corpus deduplication and canonical grouping.
// Considers exact file hashes, normalized extracted text hashes, near-duplicate
// MinHash similarity, canonical course identity (institution + course code with
// section suffixes stripped), term, instructors, revised editions, section clones,
// and previously screened-out documents. Never deletes verified records or history.
import { join } from 'node:path';
import { fingerprintSimilarity, listDocIds, loadSettings, readAnnotation, readMeta } from './corpus';
import { readInterpretation, readLayout } from './interpreters';
import type { DocumentMeta, SplitName } from './schemas';
import { exists, labPath, now, readJson, sha256, withLock, writeJson } from './storage';

export type DuplicateRelation =
  | 'exact-file'
  | 'exact-text'
  | 'near-duplicate'
  | 'revised-edition'
  | 'section-template-clone'
  | 'same-course-offering'
  | 'template-variant';

export interface DuplicateEdge {
  a: string;
  b: string;
  relation: DuplicateRelation;
  similarity: number;
  detail: string;
}

export interface DuplicateCluster {
  clusterId: string;
  canonicalDocId: string;
  redundantDocIds: string[];
  members: {
    docId: string;
    filename: string;
    institution?: string;
    courseCode?: string;
    canonicalCourse?: string;
    term?: string;
    split?: SplitName;
    status: string;
    verifiedItems: number;
    textHash?: string;
  }[];
  relations: DuplicateRelation[];
  crossSplit: boolean;
}

export interface DedupeReport {
  generatedAt: string;
  documentsScanned: number;
  screenedOutCount: number;
  redundantDocumentCount: number;
  canonicalDocumentCount: number;
  byRelation: Record<DuplicateRelation, number>;
  clusters: DuplicateCluster[];
  /** Non-canonical documents that are exact-text or near-identical clones (>= 0.90) of a canonical document in the same cluster. */
  redundantDocIds: string[];
  /** Map from redundant docId to its canonical docId. */
  canonicalOf: Record<string, string>;
}

const subjectAliases: Record<string, string> = {
  COMMERCE: 'COMM',
  PSYCHOLOGY: 'PSY',
  PSYCH: 'PSY',
  PSYC: 'PSY',
  SOCIOLOGY: 'SOC',
  SOCIOL: 'SOC',
  HISTORY: 'HIST',
  MATHEMATICS: 'MATH',
  ECONOMICS: 'ECON',
  BIOLOGY: 'BIO',
  BIOL: 'BIO',
  CHEMISTRY: 'CHEM',
  PHYSICS: 'PHYS',
  PHILOSOPHY: 'PHIL',
  POLITICALSCIENCE: 'POLI',
  POLSCI: 'POLI',
  COMPUTERSCIENCE: 'CS',
  COMPSCI: 'CS',
  MECHANICALENGINEERING: 'MECHENG',
  CIVILENGINEERING: 'CIVENG',
  ELECTRICALENGINEERING: 'ELECENG',
  SOFTWAREENGINEERING: 'SFWRENG',
  ENGLISH: 'ENGL',
  GEOGRAPHY: 'GEOG',
  CLASSICS: 'CLAS',
  RELIGION: 'RELI',
};

/** Normalize extracted text so cosmetic whitespace/page-number differences collapse to one hash. */
export function normalizedTextHash(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/\bpage\s+\d+\s+(?:of|\/)\s+\d+\b/gi, ' ')
    .replace(/^\s*\d{1,3}\s*$/gm, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return sha256(cleaned).slice(0, 16);
}

/** Extract a normalized base course code (stripping section suffixes like AB, CDE, C02, 001). */
export function canonicalCourseCode(courseCode?: string | null, filename?: string): string | undefined {
  const fromMeta = normalizeCode(courseCode);
  if (fromMeta) return fromMeta;
  if (!filename) return undefined;
  const stem = filename.replace(/\.[^.]+$/, '');
  const match = /\b([A-Za-z]{2,12})[\s_-]*(\d[A-Za-z0-9]{2,7})\b/.exec(stem);
  if (!match) return undefined;
  const subj = match[1].toUpperCase();
  if (/^(?:FALL|WINTER|SPRING|SUMMER|COURSE|OUTLINE|SYLLABUS|SECTION|VERSION|DRAFT|FINAL|REVISED|TERM|WEEK|PAGE)$/.test(subj)) return undefined;
  return normalizeCode(`${match[1]} ${match[2]}`);
}

function normalizeCode(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase()
    .replace(/\b(?:SEC(?:TION)?|LEC|TUT|LAB)\s*[A-Z0-9-]+\b/g, ' ')
    .replace(/[-_\s]+C\d{2}(?:-C\d{2})*\b/g, ' ')
    .replace(/[-_\s]+0\d{2}\b/g, ' ')
    .trim();
  // Match subject + McMaster-style (2FA3, 4P03) OR standard 3-4 digit number (+ optional single course letter, dropping multi-letter section tails like CDE/AB)
  const mcmaster = /([A-Z]{2,15}(?:\s+[A-Z]{2,15})?)\s*[-_\s]?\s*(\d[A-Z]{1,2}\d{1,2})\b/.exec(upper);
  if (mcmaster) {
    const subj = canonicalSubject(mcmaster[1]);
    return `${subj}${mcmaster[2]}`;
  }
  const standard = /([A-Z]{2,15}(?:\s+[A-Z]{2,15})?)\s*[-_\s]?\s*(\d{3,4})([A-Z]{1,4})?\b/.exec(upper);
  if (standard) {
    const subj = canonicalSubject(standard[1]);
    const num = standard[2];
    // Strip Carleton/standard section letters (A, B, C, AB, CDE, T, R, V) so sections of the same course group together.
    return `${subj}${num}`;
  }
  return undefined;
}

function canonicalSubject(raw: string): string {
  const compact = raw.replace(/[^A-Z]/g, '');
  return subjectAliases[compact] ?? compact;
}

const normInst = (name?: string) => (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const normTerm = (term?: string) => {
  if (!term) return undefined;
  const m = /\b(fall|autumn|winter|spring|summer)\b[^\d]{0,10}((?:19|20)\d{2})/i.exec(term);
  if (m) return `${m[1].toLowerCase() === 'autumn' ? 'fall' : m[1].toLowerCase()}-${m[2]}`;
  const y = /\b((?:19|20)\d{2})\s*[-–/]\s*((?:19|20)?\d{2})\b/.exec(term);
  if (y) return `${y[1]}-${y[2].slice(-2)}`;
  return term.trim().toLowerCase().replace(/\s+/g, ' ');
};

export function canonicalCourseKey(meta: Pick<DocumentMeta, 'institution' | 'courseCode' | 'filename'>): string | undefined {
  const code = canonicalCourseCode(meta.courseCode?.value, meta.filename);
  if (!code) return undefined;
  return `${normInst(meta.institution?.value)}|${code}`;
}

const revisionPattern = /(?:[-_\s](?:v\d+|rev(?:ised)?\d*|\d)|\(\d+\))\.[^.]+$/i;

export interface ScreenedRecord { id: string; filename?: string; institution?: string; reason: string | null; url?: string }

/** Load previously screened-out document IDs/reasons from corpus-screening.json and screened-out/. */
export async function loadScreenedOut(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const screeningPath = labPath('corpus-screening.json');
  if (await exists(screeningPath)) {
    const raw = await readJson<unknown>(screeningPath, []);
    const items = Array.isArray(raw) ? raw as ScreenedRecord[] : [];
    for (const item of items) {
      if (item && typeof item.id === 'string' && item.reason) map.set(item.id, item.reason);
    }
  }
  const screenedDir = labPath('screened-out');
  if (await exists(screenedDir)) {
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(screenedDir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory() && !map.has(e.name)) map.set(e.name, 'previously screened out');
    }
  }
  return map;
}

export async function checkScreenedOut(docId: string): Promise<string | undefined> {
  const screened = await loadScreenedOut();
  return screened.get(docId);
}

interface DocInfo {
  meta: DocumentMeta;
  textHash?: string;
  canonicalCourse?: string;
  courseKey?: string;
  term?: string;
  instructors: Set<string>;
  split?: SplitName;
  status: string;
  verifiedItems: number;
}

async function gatherDocInfos(splitMap?: Record<string, SplitName>): Promise<DocInfo[]> {
  const out: DocInfo[] = [];
  for (const docId of await listDocIds()) {
    let meta: DocumentMeta;
    try { meta = await readMeta(docId); } catch { continue; }
    const layout = await readLayout(docId);
    const annotation = await readAnnotation(docId);
    let interp = await readInterpretation(docId);
    if (!interp && annotation?.baseInterpretation) {
      interp = await readInterpretation(docId, annotation.baseInterpretation.interpreter, annotation.baseInterpretation.version);
    }
    const textHash = meta.textHash ?? (layout?.text ? normalizedTextHash(layout.text) : undefined);
    const instructors = new Set<string>();
    for (const person of interp?.draft.details?.people ?? []) {
      if (person.role !== 'instructor') continue;
      if (person.email && person.name) instructors.add(person.email.toLowerCase());
      if (person.name && person.name.trim().split(/\s+/).length >= 2) {
        instructors.add(`${normInst(meta.institution?.value)}|${person.name.trim().toLowerCase().replace(/\s+/g, ' ')}`);
      }
    }
    const verifiedItems = (annotation?.dateMentions.filter(d => d.verifiedBy.length > 0).length ?? 0)
      + (annotation?.sections.filter(s => s.verifiedBy.length > 0).length ?? 0)
      + (annotation?.semantics?.filter(s => s.verifiedBy.length > 0).length ?? 0)
      + (annotation?.records.filter(r => r.verifiedBy.length > 0).length ?? 0);
    const canonicalCourse = canonicalCourseCode(meta.courseCode?.value, meta.filename);
    out.push({
      meta,
      textHash,
      canonicalCourse,
      courseKey: canonicalCourse ? `${normInst(meta.institution?.value)}|${canonicalCourse}` : undefined,
      term: normTerm(meta.term?.value ?? interp?.draft.details?.term ?? undefined),
      instructors,
      split: splitMap?.[docId],
      status: annotation?.status ?? 'not-interpreted',
      verifiedItems,
    });
  }
  return out;
}

/**
 * Full multi-signal corpus deduplication audit.
 * Identifies exact-file, exact-text, near-duplicate (>=0.85), revised editions,
 * section template clones, and template variants, then picks one canonical
 * representative per redundant cluster without deleting any records or history.
 */
export async function analyzeCorpusDuplicates(options: { write?: boolean; nearDuplicateThreshold?: number; canonicalCloneThreshold?: number } = {}): Promise<DedupeReport> {
  const settings = await loadSettings();
  const nearThreshold = options.nearDuplicateThreshold ?? 0.85;
  const cloneThreshold = options.canonicalCloneThreshold ?? 0.90;
  const templateThreshold = settings.templateThreshold;
  const splitsFile = await readJson<{ groups?: Record<string, { split: SplitName }>; docGroup?: Record<string, string> }>(labPath('splits.json'), {});
  const splitMap: Record<string, SplitName> = {};
  for (const [docId, g] of Object.entries(splitsFile.docGroup ?? {})) {
    const sp = splitsFile.groups?.[g]?.split;
    if (sp) splitMap[docId] = sp;
  }
  const docs = await gatherDocInfos(splitMap);
  const screenedOut = await loadScreenedOut();
  const edges: DuplicateEdge[] = [];
  const byRelation: Record<DuplicateRelation, number> = {
    'exact-file': 0,
    'exact-text': 0,
    'near-duplicate': 0,
    'revised-edition': 0,
    'section-template-clone': 0,
    'same-course-offering': 0,
    'template-variant': 0,
  };

  for (let i = 0; i < docs.length; i++) {
    const a = docs[i];
    for (let j = i + 1; j < docs.length; j++) {
      const b = docs[j];
      const sim = fingerprintSimilarity(a.meta.fingerprint, b.meta.fingerprint);
      const sameCourse = !!a.courseKey && a.courseKey === b.courseKey;
      const sameTerm = !!a.term && a.term === b.term;
      const sharedInst = [...a.instructors].some(x => b.instructors.has(x));
      let relation: DuplicateRelation | undefined;
      let detail = '';

      if (a.meta.sha256 === b.meta.sha256) {
        relation = 'exact-file';
        detail = 'identical sha256';
      } else if (a.textHash && b.textHash && a.textHash === b.textHash) {
        relation = 'exact-text';
        detail = `identical normalized text (${a.textHash})`;
      } else if (sim >= nearThreshold) {
        relation = 'near-duplicate';
        detail = `MinHash similarity ${sim.toFixed(3)}`;
      } else if (sameCourse && sameTerm && (sharedInst || revisionPattern.test(a.meta.filename) || revisionPattern.test(b.meta.filename)) && sim >= 0.60) {
        relation = 'revised-edition';
        detail = `same course ${a.canonicalCourse} (${a.term}), similarity ${sim.toFixed(3)}`;
      } else if (sameCourse && sameTerm && sim >= templateThreshold) {
        relation = 'section-template-clone';
        detail = `same offering ${a.canonicalCourse} (${a.term}), template similarity ${sim.toFixed(3)}`;
      } else if (sameCourse && sameTerm) {
        relation = 'same-course-offering';
        detail = `same offering ${a.canonicalCourse} (${a.term}), distinct content (${sim.toFixed(3)})`;
      } else if (sim >= templateThreshold) {
        relation = 'template-variant';
        detail = `template similarity ${sim.toFixed(3)}`;
      }

      if (relation) {
        byRelation[relation]++;
        edges.push({ a: a.meta.docId, b: b.meta.docId, relation, similarity: Math.round(sim * 1000) / 1000, detail });
      }
    }
  }

  // Build strict redundant-clone clusters: exact-file, exact-text, or near-duplicate >= cloneThreshold,
  // or revised-edition with similarity >= 0.85. Genuinely distinct sections/terms are kept!
  const parent = new Map(docs.map(d => [d.meta.docId, d.meta.docId]));
  const find = (x: string): string => {
    const p = parent.get(x)!;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const clusterRelations = new Map<string, Set<DuplicateRelation>>();
  for (const edge of edges) {
    const isRedundant =
      edge.relation === 'exact-file'
      || edge.relation === 'exact-text'
      || (edge.relation === 'near-duplicate' && edge.similarity >= cloneThreshold)
      || (edge.relation === 'revised-edition' && edge.similarity >= 0.85);
    if (!isRedundant) continue;
    const ra = find(edge.a), rb = find(edge.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    const root = find(edge.a);
    let set = clusterRelations.get(root);
    if (!set) { set = new Set(); clusterRelations.set(root, set); }
    set.add(edge.relation);
  }

  const byRoot = new Map<string, DocInfo[]>();
  for (const d of docs) {
    const root = find(d.meta.docId);
    let list = byRoot.get(root);
    if (!list) { list = []; byRoot.set(root, list); }
    list.push(d);
  }

  const statusRank: Record<string, number> = { complete: 3, 'in-progress': 2, flagged: 1, unreviewed: 0, 'not-interpreted': -1 };
  const clusters: DuplicateCluster[] = [];
  const redundantDocIds: string[] = [];
  const canonicalOf: Record<string, string> = {};

  for (const [root, members] of byRoot) {
    if (members.length < 2) continue;
    const sorted = [...members].sort((a, b) =>
      (statusRank[b.status] ?? 0) - (statusRank[a.status] ?? 0)
      || b.verifiedItems - a.verifiedItems
      || a.meta.importedAt.localeCompare(b.meta.importedAt)
      || a.meta.docId.localeCompare(b.meta.docId),
    );
    const canonical = sorted[0];
    const redundant = sorted.slice(1).map(m => m.meta.docId);
    for (const id of redundant) {
      redundantDocIds.push(id);
      canonicalOf[id] = canonical.meta.docId;
    }
    const splits = new Set(sorted.map(m => m.split).filter(Boolean));
    clusters.push({
      clusterId: `dup-${root.slice(0, 10)}`,
      canonicalDocId: canonical.meta.docId,
      redundantDocIds: redundant,
      members: sorted.map(m => ({
        docId: m.meta.docId,
        filename: m.meta.filename,
        institution: m.meta.institution?.value,
        courseCode: m.meta.courseCode?.value,
        canonicalCourse: m.canonicalCourse,
        term: m.term,
        split: m.split,
        status: m.status,
        verifiedItems: m.verifiedItems,
        textHash: m.textHash,
      })),
      relations: [...(clusterRelations.get(root) ?? [])],
      crossSplit: splits.size > 1,
    });
  }

  clusters.sort((a, b) => b.members.length - a.members.length || a.clusterId.localeCompare(b.clusterId));
  redundantDocIds.sort();

  const report: DedupeReport = {
    generatedAt: now(),
    documentsScanned: docs.length,
    screenedOutCount: screenedOut.size,
    redundantDocumentCount: redundantDocIds.length,
    canonicalDocumentCount: docs.length - redundantDocIds.length,
    byRelation,
    clusters,
    redundantDocIds,
    canonicalOf,
  };

  if (options.write) {
    await withLock(() => writeJson(labPath('dedupe.json'), report));
  }
  return report;
}

export async function readDedupeReport(): Promise<DedupeReport | undefined> {
  const path = labPath('dedupe.json');
  return await exists(path) ? readJson<DedupeReport>(path) : undefined;
}

/** Return cached dedupe.json if corpus document count matches, otherwise recompute and persist. */
export async function getDedupeReport(force = false): Promise<DedupeReport> {
  if (!force) {
    const cached = await readDedupeReport();
    if (cached && cached.documentsScanned === (await listDocIds()).length) return cached;
  }
  return analyzeCorpusDuplicates({ write: true });
}
