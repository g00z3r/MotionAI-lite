// Immutable, versioned datasets. A version is the content hash of its examples,
// gold documents and label policy, so identical inputs give the identical version.
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluationOnlySource, listDocIds } from './corpus';
import { getDedupeReport } from './dedupe';
import { defaultPolicy, documentExamples, goldDocument, loadDocument, type Example, type GoldDocument, type LabelPolicy } from './examples';
import { migrate } from './migrations';
import { LAB_SCHEMA_VERSION, tasks, type SplitName, type TaskName } from './schemas';
import { assignSplits, checkSplits, readSplits } from './splits';
import { LabError, codeCommit, exists, labPath, listDirs, now, readJson, readJsonl, safeId, stableHash, withLock, writeFileAtomic, writeJson } from './storage';

const require = createRequire(import.meta.url);
const Zip = require('adm-zip') as new (input?: string | Buffer) => {
  addLocalFolder(path: string, zipPath?: string): void; addFile(name: string, data: Buffer): void; writeZip(path: string): void; toBuffer(): Buffer;
  getEntries(): { entryName: string; isDirectory: boolean; getData(): Buffer }[];
};

export interface DatasetManifest {
  schemaVersion: number; version: string; createdAt: string; codeCommit: string; policy: LabelPolicy;
  documents: { docId: string; split: SplitName; status: string; usableForDocumentEval: boolean }[];
  counts: Record<TaskName, Record<SplitName, Record<string, number>>>;
  actorMix: Record<string, number>;
  verificationMix: Record<string, number>;
  splitsUpdatedAt: string;
  contentHash: string;
}
export type DatasetExample = Example<unknown> & { split: SplitName };

const datasetDir = (version: string) => labPath('datasets', safeId(version));

export async function buildDataset(policy: LabelPolicy = defaultPolicy, options: { dedupeClones?: boolean; humanDeadlines?: boolean } = {}) {
  await assignSplits();
  const splits = await readSplits();
  const excluded = new Set((await checkSplits()).excluded);
  const dedupe = options.dedupeClones === false ? undefined : await getDedupeReport();
  const redundant = new Set(dedupe?.redundantDocIds ?? []);
  const examples = Object.fromEntries(tasks.map(task => [task, [] as DatasetExample[]])) as Record<TaskName, DatasetExample[]>;
  const documents: (GoldDocument & { split: SplitName })[] = [];
  const skipped: { docId: string; reason: string }[] = [];
  const evaluationOnlyTrainDocs: string[] = [];
  for (const docId of await listDocIds()) {
    if (excluded.has(docId)) { skipped.push({ docId, reason: 'related documents cross frozen splits' }); continue; }
    if (redundant.has(docId)) { skipped.push({ docId, reason: `redundant near-duplicate of ${dedupe!.canonicalOf[docId]}` }); continue; }
    const group = splits.docGroup[docId];
    if (!group) { skipped.push({ docId, reason: 'no split (not interpreted or no text)' }); continue; }
    const split = splits.groups[group].split;
    const doc = await loadDocument(docId);
    if (!doc.annotation || !doc.layout) { skipped.push({ docId, reason: 'not interpreted' }); continue; }
    if (split === 'train' && evaluationOnlySource(doc.meta)) evaluationOnlyTrainDocs.push(docId);
    else {
      const { dateRole, sectionKind, semantic } = documentExamples(doc, policy, split === 'train');
      examples['date-role'].push(...dateRole.map(e => ({ ...e, split })));
      examples['section-kind'].push(...sectionKind.map(e => ({ ...e, split })));
      for (const e of semantic) examples[e.task as TaskName].push({ ...e, split });
    }
    const gold = goldDocument(doc, policy);
    if (gold) documents.push({ ...gold, split });
  }
  if (options.humanDeadlines) {
    const { humanDateExamples } = await import('./humanPilot');
    const existing = new Set(examples['date-role'].map(e => e.id));
    for (const example of await humanDateExamples()) {
      if (!existing.has(example.id) && (policy.minVerification !== 'independently-validated' || example.labelSource.verification === 'independently-validated')) {
        examples['date-role'].push(example);
      }
    }
  }
  for (const task of tasks) examples[task].sort((a, b) => a.id.localeCompare(b.id));
  documents.sort((a, b) => a.docId.localeCompare(b.docId));
  const contentHash = stableHash({ policy, examples, documents });
  const version = `ds-${contentHash.slice(0, 12)}`;
  const counts = Object.fromEntries(tasks.map(task => [task, Object.fromEntries((['train', 'validation', 'test'] as SplitName[]).map(split => {
    const byLabel: Record<string, number> = {};
    for (const e of examples[task].filter(x => x.split === split)) byLabel[e.label] = (byLabel[e.label] ?? 0) + 1;
    return [split, byLabel];
  }))])) as DatasetManifest['counts'];
  const actorMix: Record<string, number> = {}, verificationMix: Record<string, number> = {};
  for (const e of Object.values(examples).flat()) {
    for (const a of e.labelSource.actors) actorMix[a.split(':')[0]] = (actorMix[a.split(':')[0]] ?? 0) + 1;
    verificationMix[e.labelSource.verification] = (verificationMix[e.labelSource.verification] ?? 0) + 1;
  }
  const manifest: DatasetManifest = {
    schemaVersion: LAB_SCHEMA_VERSION, version, createdAt: now(), codeCommit: codeCommit(), policy,
    documents: documents.map(d => ({ docId: d.docId, split: d.split, status: d.status, usableForDocumentEval: d.usable })),
    counts, actorMix, verificationMix, splitsUpdatedAt: splits.updatedAt, contentHash,
  };
  return withLock(async () => {
    const dir = datasetDir(version);
    if (await exists(join(dir, 'manifest.json'))) return { manifest: await readManifest(version), created: false, skipped, evaluationOnlyTrainDocs };
    for (const task of tasks) await writeFileAtomic(join(dir, `${task}.jsonl`), examples[task].map(e => JSON.stringify(e)).join('\n') + (examples[task].length ? '\n' : ''));
    await writeFileAtomic(join(dir, 'documents.jsonl'), documents.map(d => JSON.stringify(d)).join('\n') + (documents.length ? '\n' : ''));
    await writeJson(join(dir, 'manifest.json'), manifest);
    return { manifest, created: true, skipped, evaluationOnlyTrainDocs };
  });
}

export async function readManifest(version: string): Promise<DatasetManifest> {
  const path = join(datasetDir(version), 'manifest.json');
  if (!await exists(path)) throw new LabError('NOT_FOUND', `No dataset ${version}.`);
  return migrate<DatasetManifest>('dataset', await readJson(path));
}
export const readExamples = (version: string, task: TaskName) => readJsonl<DatasetExample>(join(datasetDir(version), `${task}.jsonl`));
export const readGoldDocuments = (version: string) => readJsonl<GoldDocument & { split: SplitName }>(join(datasetDir(version), 'documents.jsonl'));

export async function listDatasets() {
  const out: DatasetManifest[] = [];
  for (const version of await listDirs(labPath('datasets'))) { try { out.push(await readManifest(version)); } catch { /* partial */ } }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function latestDataset() {
  const [latest] = await listDatasets();
  if (!latest) throw new LabError('NO_DATASET', 'No dataset yet. Run `lab dataset build` after reviewing documents.');
  return latest;
}

/** Self-contained zip: manifest, examples, gold documents and the schema description. */
export async function exportDataset(version: string, out: string) {
  const manifest = await readManifest(version);
  const zip = new Zip();
  zip.addLocalFolder(datasetDir(version), version);
  zip.addFile(`${version}/README.txt`, Buffer.from([
    `Motion Training Lab dataset ${version} (schema v${manifest.schemaVersion}).`,
    'Files: manifest.json, one JSONL file per task, and documents.jsonl.',
    'Each example: id, docId, split, task, label (gold), baseline (deterministic interpreter), labelSource {kind, verification, actors}, input (raw features).',
    'Schemas are documented in docs/TRAINING_LAB_GUIDE.md. The files contain source text from the documents: do not commit or share them publicly.',
  ].join('\n')));
  await mkdir(join(out, '..'), { recursive: true }).catch(() => undefined);
  zip.writeZip(out);
  return { version, path: out };
}

export async function importDataset(path: string) {
  const zip = new Zip(await readFile(path));
  const entries = zip.getEntries().filter(e => !e.isDirectory);
  const manifestEntry = entries.find(e => /(^|\/)manifest\.json$/.test(e.entryName));
  if (!manifestEntry) throw new LabError('INVALID_INPUT', 'The archive has no manifest.json.');
  const manifest = migrate<DatasetManifest>('dataset', JSON.parse(manifestEntry.getData().toString('utf8')));
  safeId(manifest.version);
  const read = (name: string) => entries.find(e => e.entryName.endsWith(`/${name}`) || e.entryName === name)?.getData().toString('utf8') ?? '';
  const parse = (text: string) => text.split('\n').filter(Boolean).map(l => JSON.parse(l));
  const files = tasks.map(task => `${task}.jsonl`).filter(name => entries.some(e => e.entryName.endsWith(`/${name}`) || e.entryName === name));
  const examples = Object.fromEntries(files.map(name => [name.replace(/\.jsonl$/, ''), parse(read(name))]));
  const documents = parse(read('documents.jsonl'));
  if (stableHash({ policy: manifest.policy, examples, documents }) !== manifest.contentHash) throw new LabError('INTEGRITY', 'Dataset contents do not match the manifest hash; the archive was modified or truncated.');
  return withLock(async () => {
    const dir = datasetDir(manifest.version);
    if (await exists(join(dir, 'manifest.json'))) return { version: manifest.version, imported: false };
    for (const name of [...files, 'documents.jsonl']) await writeFileAtomic(join(dir, name), read(name));
    await writeJson(join(dir, 'manifest.json'), manifest);
    return { version: manifest.version, imported: true };
  });
}

