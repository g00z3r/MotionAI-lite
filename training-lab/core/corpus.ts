// Corpus management: import, dedupe, provenance, metadata, facets.
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { migrate } from './migrations';
import { annotationSchema, documentMetaSchema, labSettingsSchema, LAB_SCHEMA_VERSION, type Actor, type Annotation, type DocumentMeta, type LabSettings } from './schemas';
import { LabError, docDir, exists, labPath, listDirs, now, readJson, sha256, withLock, writeFileAtomic, writeJson } from './storage';

export const MAX_BYTES = 10 * 1024 * 1024;
export const SUPPORTED = /\.(pdf|docx|txt)$/i;

export async function loadSettings(): Promise<LabSettings> {
  const path = labPath('lab.json');
  if (await exists(path)) return labSettingsSchema.parse(migrate('settings', await readJson(path)));
  const settings: LabSettings = { schemaVersion: LAB_SCHEMA_VERSION, createdAt: now(), reviewPicks: 0, auditEvery: 5, templateThreshold: 0.7, seed: 1507 };
  await withLock(() => writeJson(path, settings));
  return settings;
}
export async function saveSettings(settings: LabSettings) { await withLock(() => writeJson(labPath('lab.json'), labSettingsSchema.parse(settings))); }

export async function readMeta(docId: string): Promise<DocumentMeta> {
  const path = join(docDir(docId), 'meta.json');
  if (!await exists(path)) throw new LabError('NOT_FOUND', `No document ${docId}.`);
  return documentMetaSchema.parse(migrate('meta', await readJson(path)));
}

export const evaluationOnlySource = (meta: DocumentMeta) =>
  /\bevaluation\s+only\b|\bnot\s+(?:for|cleared for)\s+(?:model\s+)?(?:fitting|training)\b|\bcached evaluation corpus\b|\balready in evaluation[\\/]/i.test(meta.source.permissionNote ?? '');
export const writeMeta = (meta: DocumentMeta) => withLock(() => writeJson(join(docDir(meta.docId), 'meta.json'), documentMetaSchema.parse(meta)));

export async function readAnnotation(docId: string): Promise<Annotation | undefined> {
  const path = join(docDir(docId), 'annotation.json');
  if (!await exists(path)) return undefined;
  return annotationSchema.parse(migrate('annotation', await readJson(path)));
}

export const sourcePath = (meta: DocumentMeta) => join(docDir(meta.docId), `source.${meta.format}`);
export const readSource = (meta: DocumentMeta) => readFile(sourcePath(meta));
export const listDocIds = () => listDirs(labPath('documents'));

export function validateBytes(filename: string, bytes: Uint8Array): DocumentMeta['format'] {
  const format = SUPPORTED.exec(filename)?.[1].toLowerCase() as DocumentMeta['format'] | undefined;
  if (!format) throw new LabError('UNSUPPORTED', `${filename}: only PDF, DOCX and UTF-8 text files are supported.`);
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new LabError('SIZE', `${filename}: files must be between 1 byte and 10 MB.`);
  const head = Buffer.from(bytes.subarray(0, 5));
  if (format === 'pdf' && head.toString('latin1') !== '%PDF-') throw new LabError('FORMAT', `${filename}: not a PDF file.`);
  if (format === 'docx' && !head.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) throw new LabError('FORMAT', `${filename}: not a DOCX file.`);
  if (format === 'txt') {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (text.includes('\u0000') || text.includes('\ufffd')) throw new LabError('FORMAT', `${filename}: not UTF-8 text.`);
  }
  return format;
}

export interface ImportOptions {
  actor: Actor;
  source?: DocumentMeta['source'];
  institution?: string;
  region?: string;
  permissionNote?: string;
  enqueue?: boolean;
}
export interface ImportResult { filename: string; status: 'imported' | 'duplicate' | 'rejected'; docId?: string; duplicateOf?: string; error?: string }

/** Import one file. Exact duplicates (same sha256) are idempotent: reported, never re-stored. */
export async function importDocument(filename: string, bytes: Uint8Array, options: ImportOptions): Promise<ImportResult> {
  const name = basename(filename).slice(0, 260);
  let format: DocumentMeta['format'];
  try { format = validateBytes(name, bytes); }
  catch (error) { return { filename: name, status: 'rejected', error: (error as Error).message }; }
  const hash = sha256(bytes);
  const docId = hash.slice(0, 16);
  return withLock(async () => {
    if (await exists(join(docDir(docId), 'meta.json'))) return { filename: name, status: 'duplicate' as const, docId, duplicateOf: docId };
    const { checkScreenedOut } = await import('./dedupe');
    const screenedReason = await checkScreenedOut(docId);
    if (screenedReason) return { filename: name, status: 'rejected' as const, docId, error: `Previously screened out: ${screenedReason}` };
    const meta: DocumentMeta = {
      schemaVersion: LAB_SCHEMA_VERSION, docId, sha256: hash, filename: name, format, size: bytes.length,
      importedAt: now(), importedBy: options.actor,
      source: { kind: 'upload', ...options.source, ...(options.permissionNote ? { permissionNote: options.permissionNote } : {}) },
      ...(options.institution ? { institution: { value: options.institution, source: 'confirmed' as const } } : {}),
      ...(options.region ? { region: { value: options.region, source: 'confirmed' as const } } : {}),
    };
    await writeFileAtomic(join(docDir(docId), `source.${format}`), bytes);
    await writeMeta(meta);
    if (options.enqueue !== false) {
      const { enqueue } = await import('./queue');
      await enqueue([docId]);
    }
    return { filename: name, status: 'imported' as const, docId };
  });
}

async function walk(path: string, out: string[]) {
  const info = await stat(path);
  if (info.isFile()) { if (SUPPORTED.test(path)) out.push(path); return; }
  for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    await walk(join(path, entry.name), out);
  }
}

/** Import files and whole folders (recursively). Unsupported files are skipped and reported. */
export async function importPaths(paths: string[], options: ImportOptions) {
  const files: { path: string; root?: string }[] = [];
  for (const raw of paths) {
    const path = resolve(raw);
    const info = await stat(path).catch(() => undefined);
    if (!info) { files.push({ path }); continue; }
    const found: string[] = [];
    await walk(path, found);
    files.push(...found.map(p => ({ path: p, root: info.isDirectory() ? path : undefined })));
  }
  const results: ImportResult[] = [];
  for (const file of files) {
    let bytes: Buffer;
    try { bytes = await readFile(file.path); }
    catch { results.push({ filename: basename(file.path), status: 'rejected', error: 'File not found or unreadable.' }); continue; }
    results.push(await importDocument(basename(file.path), bytes, {
      ...options,
      source: options.source ?? { kind: file.root ? 'folder' : 'upload', path: file.root ? relative(file.root, file.path) : basename(file.path) },
    }));
  }
  return summarizeImport(results);
}

export function summarizeImport(results: ImportResult[]) {
  return {
    imported: results.filter(r => r.status === 'imported').length,
    duplicates: results.filter(r => r.status === 'duplicate').length,
    rejected: results.filter(r => r.status === 'rejected').length,
    results,
  };
}

// ---------- Metadata inference ----------

const disciplines: [RegExp, string][] = [
  [/^(?:MATH|MTH|STAT|STATS|ARTSSCI)\b/, 'mathematics'], [/^(?:CS|COMPSCI|COMP|CSC|CPS|CISC|SFWRENG|SE)\b/, 'computer science'],
  [/^(?:PHYS|PHY|ASTRO|ASTR)\b/, 'physics'], [/^(?:CHEM|CHM)\b/, 'chemistry'], [/^(?:BIO|BIOL|BIOLOGY|BIOCHEM|BCH|MOLBIOL)\b/, 'life sciences'],
  [/^(?:HIST|HISTORY|HIS|HST)\b/, 'history'], [/^(?:ENG|ENGL|ENGLISH)\b(?!\s*\d[A-Z])/, 'english'], [/^(?:PSYC|PSYCH|PSY|PNB)\b/, 'psychology'],
  [/^(?:ECON|ECO|EC)\b/, 'economics'], [/^(?:SOC|SOCIOL|SOCIOLOGY)\b/, 'sociology'], [/^(?:POL|POLI|POLSCI|POLS)\b/, 'political science'],
  [/^(?:PHIL|PHL)\b/, 'philosophy'], [/^(?:CIV|CIVENG|CIVIL|MECH|MECHENG|ME|ELEC|ELECENG|ENGINEER|ENGPHYS|CHEMENG|MATLS|ENGR|ECE|MSE)\b/, 'engineering'],
  [/^(?:GEOG|GGR|EARTHSC|ENVIR|ENVSC|GEO)\b/, 'geography and environment'], [/^(?:HUMAN|HUMANITIES|CMST|CLASSICS|CLAS|GKROMST|LATIN|GREEK)\b/, 'humanities'],
  [/^(?:NURS|NUR|HTHSCI|HLTH|KIN|KINESIOL|OCC|POTH|PT|REHAB|MED|PHARM)\b/, 'health sciences'], [/^(?:BUS|COMMERCE|COMM|MGMT|ACCT|FIN|MKTG|ADMS)\b/, 'business'],
  [/^(?:LAW|LEGAL)\b/, 'law'], [/^(?:MUSIC|MUS|ART|ARTHIST|FILM|THTR|DANCE)\b/, 'arts'], [/^(?:LING|FRENCH|FREN|SPAN|GERMAN|LANG)\b/, 'languages'],
];
export function inferDiscipline(courseCode?: string | null) {
  const code = (courseCode ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  return disciplines.find(([pattern]) => pattern.test(code))?.[1];
}

const seasons: Record<string, [string, string]> = { fall: ['09-01', '12-31'], autumn: ['09-01', '12-31'], winter: ['01-01', '04-30'], spring: ['05-01', '06-30'], summer: ['05-01', '08-31'] };
/** Academic period from a term string such as "Fall 2025", "Winter 2026" or "2025-26". */
export function inferPeriod(term: string | null | undefined, text = ''): { start: string; end: string } | undefined {
  const source = term || '';
  const season = /\b(fall|autumn|winter|spring|summer)\b[^\d]{0,12}((?:19|20)\d{2})/i.exec(source) ?? /\b(fall|autumn|winter|spring|summer)\b[^\d]{0,12}((?:19|20)\d{2})/i.exec(text.slice(0, 4000));
  if (season) { const [s, e] = seasons[season[1].toLowerCase()]; return { start: `${season[2]}-${s}`, end: `${season[2]}-${e}` }; }
  const span = /\b((?:19|20)\d{2})\s*[-–/]\s*((?:19|20)?\d{2})\b/.exec(source) ?? /\b((?:19|20)\d{2})\s*[-–/]\s*((?:19|20)?\d{2})\b/.exec(text.slice(0, 4000));
  if (span) { const first = Number(span[1]); return { start: `${first}-09-01`, end: `${first + 1}-04-30` }; }
  const years = [...text.slice(0, 20000).matchAll(/\b(20[12]\d)\b/g)].map(m => m[1]);
  if (years.length) {
    const counts = new Map<string, number>();
    for (const y of years) counts.set(y, (counts.get(y) ?? 0) + 1);
    const year = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0][0];
    return { start: `${year}-09-01`, end: `${year}-12-31` };
  }
  return undefined;
}

/** MinHash over masked 5-token shingles. Masks digits, months and emails so templates match across offerings. */
export function templateFingerprint(text: string, hashes = 64): number[] {
  const masked = text.toLowerCase()
    .replace(/[\w.+-]+@[\w.-]+/g, ' email ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/g, ' month ')
    .replace(/\d+/g, '0');
  const tokens = masked.match(/[a-z0]+/g) ?? [];
  const signature = new Array<number>(hashes).fill(0x7fffffff);
  if (tokens.length < 5) return signature;
  for (let i = 0; i + 5 <= tokens.length; i++) {
    const shingle = tokens.slice(i, i + 5).join(' ');
    for (let h = 0; h < hashes; h++) {
      let x = (0x811c9dc5 ^ (h * 0x9e3779b1)) >>> 0;
      for (let c = 0; c < shingle.length; c++) { x ^= shingle.charCodeAt(c); x = Math.imul(x, 0x01000193) >>> 0; }
      x = (x ^ (x >>> 15)) & 0x7fffffff;
      if (x < signature[h]) signature[h] = x;
    }
  }
  return signature;
}
export function fingerprintSimilarity(a?: number[], b?: number[]) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let equal = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i] && a[i] !== 0x7fffffff) equal++;
  return equal / a.length;
}

// ---------- Listing and facets ----------

export interface DocumentSummary {
  docId: string; filename: string; format: string; institution?: string; region?: string; courseCode?: string; discipline?: string;
  term?: string; pages?: number; hasText?: boolean; status: string; queue?: string; queueError?: string; records: number; pendingFields: number;
  sourceKind: string; importedAt: string; tags: string[];
}

export async function listDocuments(filter: Partial<Record<'institution' | 'discipline' | 'status' | 'format' | 'courseCode' | 'search', string>> = {}) {
  const { readQueue } = await import('./queue');
  const queue = await readQueue();
  const latestJob = new Map(queue.jobs.map(j => [j.docId, j]));
  const out: DocumentSummary[] = [];
  for (const docId of await listDocIds()) {
    let meta: DocumentMeta;
    try { meta = await readMeta(docId); } catch { continue; }
    const annotation = await readAnnotation(docId);
    const job = latestJob.get(docId);
    const live = annotation?.records.filter(r => !r.deleted) ?? [];
    const summary: DocumentSummary = {
      docId, filename: meta.filename, format: meta.format, institution: meta.institution?.value, region: meta.region?.value,
      courseCode: meta.courseCode?.value, discipline: meta.discipline?.value, term: meta.term?.value,
      pages: meta.characteristics?.pages, hasText: meta.characteristics?.hasText,
      status: annotation?.status ?? (job?.status === 'done' ? 'unreviewed' : 'not-interpreted'),
      queue: job?.status, queueError: job?.error, records: live.length,
      pendingFields: live.reduce((n, r) => n + Object.values(r.fields).filter(s => s === 'pending').length, 0),
      sourceKind: meta.source.kind, importedAt: meta.importedAt, tags: meta.tags ?? [],
    };
    const search = filter.search?.toLowerCase();
    if (filter.institution && summary.institution !== filter.institution) continue;
    if (filter.discipline && summary.discipline !== filter.discipline) continue;
    if (filter.status && summary.status !== filter.status) continue;
    if (filter.format && summary.format !== filter.format) continue;
    if (filter.courseCode && summary.courseCode !== filter.courseCode) continue;
    if (search && ![summary.filename, summary.courseCode, summary.institution, summary.term].some(v => v?.toLowerCase().includes(search))) continue;
    out.push(summary);
  }
  return out;
}

export function facets(documents: DocumentSummary[]) {
  const count = (key: keyof DocumentSummary) => {
    const map: Record<string, number> = {};
    for (const doc of documents) { const value = String(doc[key] ?? 'unknown'); map[value] = (map[value] ?? 0) + 1; }
    return map;
  };
  return { institution: count('institution'), discipline: count('discipline'), status: count('status'), format: count('format'), sourceKind: count('sourceKind') };
}

const editableMeta = ['institution', 'region', 'courseCode', 'courseName', 'term', 'discipline'] as const;
export type EditableMeta = typeof editableMeta[number] | 'academicPeriod' | 'tags' | 'permissionNote';
/** Developer-confirmed metadata. Confirmed values are never overwritten by inference. */
export async function setMeta(docId: string, patch: Partial<Record<EditableMeta, string>>) {
  return withLock(async () => {
    const meta = await readMeta(docId);
    for (const key of editableMeta) {
      const value = patch[key]?.trim();
      if (value) meta[key] = { value, source: 'confirmed' };
    }
    if (patch.academicPeriod) {
      const [start, end] = patch.academicPeriod.split('..');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '') || start > end) throw new LabError('INVALID_INPUT', 'academicPeriod must be YYYY-MM-DD..YYYY-MM-DD');
      meta.academicPeriod = { value: { start, end }, source: 'confirmed' };
    }
    if (patch.tags !== undefined) meta.tags = patch.tags.split(',').map(t => t.trim()).filter(Boolean).slice(0, 30);
    if (patch.permissionNote) meta.source.permissionNote = patch.permissionNote;
    await writeMeta(meta);
    return meta;
  });
}

export const extensionOf = (filename: string) => extname(filename).slice(1).toLowerCase();
