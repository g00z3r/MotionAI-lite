// Persistent, resumable processing queue. Each job is claimed under the lock,
// processed without the lock, and committed under the lock, so an interrupted
// run never loses completed work and two workers never process one job.
import { hostname } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { migrate } from './migrations';
import { inferDiscipline, inferPeriod, readAnnotation, readMeta, readSource, sourcePath, templateFingerprint, writeMeta } from './corpus';
import { extractLayout, getInterpreter, interpretationPath, type InterpretationFile, type Period } from './interpreters';
import { proposalRecords } from './records';
import { LAB_SCHEMA_VERSION, queueSchema, recordKinds, type Annotation, type QueueFile, type QueueJob } from './schemas';
import { docDir, labPath, now, readJson, stableHash, withLock, writeJson } from './storage';

const queuePath = () => labPath('queue.json');
const workerId = () => `${hostname()}:${process.pid}`;

export async function readQueue(): Promise<QueueFile> {
  return queueSchema.parse(migrate('queue', await readJson(queuePath(), { schemaVersion: LAB_SCHEMA_VERSION, jobs: [] })));
}
const writeQueue = (queue: QueueFile) => writeJson(queuePath(), queueSchema.parse(queue));

export async function enqueue(docIds: string[], options: { force?: boolean } = {}) {
  return withLock(async () => {
    const queue = await readQueue();
    let added = 0;
    for (const docId of docIds) {
      const open = queue.jobs.find(j => j.docId === docId && (j.status === 'pending' || j.status === 'running'));
      if (open) continue;
      if (!options.force && queue.jobs.some(j => j.docId === docId && j.status === 'done')) continue;
      queue.jobs.push({ id: randomUUID(), docId, kind: 'interpret', status: 'pending', attempts: 0, enqueuedAt: now() });
      added++;
    }
    await writeQueue(queue);
    return { added, pending: queue.jobs.filter(j => j.status === 'pending').length };
  });
}

function workerAlive(worker?: string) {
  if (!worker) return false;
  const [host, pid] = worker.split(':');
  if (host !== hostname()) return true; // Cannot check another host; leave it.
  if (Number(pid) === process.pid) return true;
  try { process.kill(Number(pid), 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Return interrupted jobs (worker process gone) to pending. */
export async function recoverInterrupted() {
  return withLock(async () => {
    const queue = await readQueue();
    let recovered = 0;
    for (const job of queue.jobs) if (job.status === 'running' && !workerAlive(job.worker)) { job.status = 'pending'; delete job.worker; recovered++; }
    if (recovered) await writeQueue(queue);
    return recovered;
  });
}

export async function retryFailed() {
  return withLock(async () => {
    const queue = await readQueue();
    let retried = 0;
    for (const job of queue.jobs) if (job.status === 'failed') { job.status = 'pending'; delete job.error; retried++; }
    await writeQueue(queue);
    return { retried };
  });
}

export async function queueStatus() {
  const queue = await readQueue();
  const count = (status: QueueJob['status']) => queue.jobs.filter(j => j.status === status).length;
  return { pending: count('pending'), running: count('running'), done: count('done'), failed: count('failed'),
    failures: queue.jobs.filter(j => j.status === 'failed').map(j => ({ docId: j.docId, error: j.error, attempts: j.attempts })) };
}

async function claim(): Promise<QueueJob | undefined> {
  return withLock(async () => {
    const queue = await readQueue();
    const job = queue.jobs.find(j => j.status === 'pending');
    if (!job) return undefined;
    job.status = 'running'; job.startedAt = now(); job.attempts++; job.worker = workerId();
    await writeQueue(queue);
    return { ...job };
  });
}

async function finish(id: string, patch: Partial<QueueJob>) {
  await withLock(async () => {
    const queue = await readQueue();
    const job = queue.jobs.find(j => j.id === id);
    if (!job) return;
    Object.assign(job, patch, { finishedAt: now() });
    delete job.worker;
    await writeQueue(queue);
  });
}

export interface QueueRunReport { startedAt: string; finishedAt: string; processed: number; succeeded: number; failed: number; results: { docId: string; status: string; detail?: unknown }[]; reportPath?: string }

/** Process pending jobs until none remain (or `limit`). Safe to interrupt and rerun. */
export async function runQueue(options: { limit?: number; onProgress?: (event: { docId: string; status: string; index: number; detail?: unknown }) => void; shouldStop?: () => boolean; writeReport?: boolean } = {}): Promise<QueueRunReport> {
  await recoverInterrupted();
  const report: QueueRunReport = { startedAt: now(), finishedAt: '', processed: 0, succeeded: 0, failed: 0, results: [] };
  while (!options.shouldStop?.() && (options.limit === undefined || report.processed < options.limit)) {
    const job = await claim();
    if (!job) break;
    report.processed++;
    try {
      const detail = await interpretDocument(job.docId);
      await finish(job.id, { status: 'done', result: detail as unknown as Record<string, unknown> });
      report.succeeded++;
      report.results.push({ docId: job.docId, status: 'done', detail });
      options.onProgress?.({ docId: job.docId, status: 'done', index: report.processed, detail });
    } catch (error) {
      const message = (error as Error).message?.slice(0, 4000) || String(error);
      await finish(job.id, { status: 'failed', error: message });
      report.failed++;
      report.results.push({ docId: job.docId, status: 'failed', detail: message });
      options.onProgress?.({ docId: job.docId, status: 'failed', index: report.processed, detail: message });
    }
  }
  report.finishedAt = now();
  if (options.writeReport !== false && report.processed) {
    report.reportPath = labPath('queue-runs', `${report.startedAt.replace(/[:.]/g, '-')}.json`);
    await writeJson(report.reportPath, report);
  }
  return report;
}

const fallbackPeriod = (): Period => { const y = new Date().getFullYear(); return { start: `${y}-09-01`, end: `${y}-12-31` }; };
const samePeriod = (a?: Period, b?: Period) => !!a && !!b && a.start === b.start && a.end === b.end;

/** Layout + interpretation + metadata inference + initial annotation (never overwrites reviewed work). */
export async function interpretDocument(docId: string, interpreterId = 'motion-deterministic') {
  const interpreter = getInterpreter(interpreterId);
  const meta = await readMeta(docId);
  const bytes = await readSource(meta);
  const layout = await extractLayout(meta.filename, bytes);
  if ('noText' in layout) {
    await withLock(async () => {
      const fresh = await readMeta(docId);
      fresh.characteristics = { pages: 0, rows: 0, tables: 0, hasText: false, twoColumn: false, tableHeavy: false };
      await writeMeta(fresh);
    });
    return { noText: true, reason: layout.reason };
  }
  let period = meta.academicPeriod?.source === 'confirmed' ? meta.academicPeriod.value : inferPeriod(meta.term?.value, layout.text) ?? fallbackPeriod();
  const heapBefore = process.memoryUsage().heapUsed;
  const started = performance.now();
  let output = await interpreter.interpret({ filename: meta.filename, bytes, period, sourcePath: sourcePath(meta) });
  if (meta.academicPeriod?.source !== 'confirmed') {
    const fromTerm = inferPeriod(output.draft.details?.term, layout.text);
    if (fromTerm && !samePeriod(fromTerm, period)) {
      period = fromTerm;
      output = await interpreter.interpret({ filename: meta.filename, bytes, period, sourcePath: sourcePath(meta) });
    }
  }
  const milliseconds = Math.round((performance.now() - started) * 10) / 10;
  const interpretation: InterpretationFile = {
    schemaVersion: LAB_SCHEMA_VERSION, interpreter: interpreter.id, version: interpreter.version, at: now(), period,
    hash: stableHash(output.draft).slice(0, 16), milliseconds, heapDeltaMb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e5) / 10, ...output,
  };
  const columns = new Set(layout.rows.map(r => r.column ?? 0));
  const tableRows = layout.rows.filter(r => r.method === 'table').length;
  await withLock(async () => {
    await writeJson(join(docDir(docId), 'layout.json'), layout);
    await writeJson(interpretationPath(docId, interpreter.id, interpreter.version), interpretation);
    const fresh = await readMeta(docId);
    const infer = <K extends 'courseCode' | 'courseName' | 'term' | 'discipline'>(key: K, value: string | null | undefined) => {
      if (value && fresh[key]?.source !== 'confirmed') fresh[key] = { value: value.slice(0, key === 'courseCode' ? 40 : 150), source: 'inferred' };
    };
    infer('courseCode', output.draft.courseCode);
    infer('courseName', output.draft.courseName);
    infer('term', output.draft.details?.term);
    infer('discipline', inferDiscipline(fresh.courseCode?.value));
    if (fresh.academicPeriod?.source !== 'confirmed') fresh.academicPeriod = { value: period, source: 'inferred' };
    fresh.characteristics = { pages: layout.pages, rows: layout.rows.length, tables: layout.tables, hasText: true,
      twoColumn: columns.size > 1, tableHeavy: tableRows > layout.rows.length * 0.3 };
    fresh.fingerprint = templateFingerprint(layout.text);
    const { normalizedTextHash } = await import('./dedupe');
    fresh.textHash = normalizedTextHash(layout.text);
    await writeMeta(fresh);
    // A newer interpreter replaces proposals nobody has touched (rev 0, unreviewed); reviews are never overwritten.
    const existing = await readAnnotation(docId);
    if (!existing || existing.rev === 0 && existing.status === 'unreviewed' && existing.baseInterpretation?.hash !== interpretation.hash) {
      const actor = { type: 'automatic' as const, id: interpreter.id };
      const annotation: Annotation = {
        schemaVersion: LAB_SCHEMA_VERSION, docId, rev: 0, status: 'unreviewed',
        baseInterpretation: { interpreter: interpreter.id, version: interpreter.version, hash: interpretation.hash },
        coverage: Object.fromEntries(recordKinds.map(k => [k, false])) as Annotation['coverage'],
        records: proposalRecords(output.draft, layout.rows, actor), sections: [], dateMentions: [], flags: [], updatedAt: now(),
      };
      await writeJson(join(docDir(docId), 'annotation.json'), annotation);
    }
  });
  return { records: output.draft.assessments.length, warnings: output.draft.warnings.length, milliseconds, period, courseCode: output.draft.courseCode };
}
