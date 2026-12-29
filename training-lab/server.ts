// Training Lab HTTP server: serves the UI and a JSON API over the same core
// library the CLI uses. Long CPU work (training, evaluation) runs the CLI in a
// child process so the GUI exercises exactly the scripted code path.
import express from 'express';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { facets, importDocument, listDocuments, readMeta, readSource, setMeta, summarizeImport, type ImportResult } from './core/corpus';
import { readDedupeReport } from './core/dedupe';
import { buildDataset, exportDataset, listDatasets, readManifest } from './core/dataset';
import { listRuns } from './core/evaluate';
import { listExperiments, summarizeExperiments } from './core/experiments';
import { trainingOverview } from './core/overview';
import { nextDocument } from './core/prioritize';
import { enqueue, queueStatus, retryFailed, runQueue } from './core/queue';
import { exportModel, listModels, promote, promotionGate, rollback, showModel, compareModels } from './core/registry';
import { applyPatch } from './core/review';
import { exportBatch, importBatch } from './core/batch';
import { parseActor, tasks, type TaskName } from './core/schemas';
import { checkSplits, readSplits } from './core/splits';
import { DEFAULT_LAB_DIR, LabError, isDefaultLabDir, labDir, labPath, readJson } from './core/storage';
import { reviewView, semanticGradeView } from './core/view';
import { importSemanticResponses, semanticBundle } from './core/semanticBatch';
import { browseHumanDocuments, humanAnswerKey, humanSource, humanSummary, openHumanSession, saveHumanDecision, undoHumanDecision } from './core/humanReview';

const app = express();
const port = Number(process.env.LAB_PORT || 3101);
const development = process.argv.includes('--dev');
app.use(express.json({ limit: '60mb' }));

type Handler = (req: express.Request, res: express.Response) => Promise<unknown>;
const route = (fn: Handler) => (req: express.Request, res: express.Response) => {
  fn(req, res).then(result => { if (!res.headersSent) res.json({ ok: true, result }); }, (error: LabError & { issues?: unknown }) => {
    const status = error.code === 'NOT_FOUND' ? 404 : error.code === 'CONFLICT' ? 409 : error.code === 'LOCKED' ? 423 : ['INVALID_INPUT', 'USAGE', 'NOT_ALLOWED', 'INVALID_ID'].includes(error.code) || error.issues ? 400 : 500;
    res.status(status).json({ ok: false, error: { code: error.code ?? 'ERROR', message: error.message, details: error.details ?? error.issues } });
  });
};
const actorOf = (req: express.Request) => parseActor(String(req.body?.actor ?? req.query.actor ?? 'human:developer'));
const taskParam = (value: unknown): TaskName => {
  if (!(tasks as readonly string[]).includes(String(value))) throw new LabError('INVALID_INPUT', `Unknown task ${value}.`);
  return value as TaskName;
};

// ---------- Background jobs (child CLI processes) ----------
interface Job { id: string; kind: string; args: string[]; status: 'running' | 'done' | 'failed'; startedAt: string; log: unknown[]; result?: unknown; error?: unknown }
const jobs = new Map<string, Job>();
function startJob(kind: string, args: string[]) {
  const job: Job = { id: randomUUID(), kind, args, status: 'running', startedAt: new Date().toISOString(), log: [] };
  jobs.set(job.id, job);
  const child = spawn(process.execPath, ['--import', 'tsx', resolve('training-lab/cli.ts'), ...args, '--json'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line);
        if (message.event === 'progress') job.log.push(message);
        else if (message.ok) { job.result = message.result; job.status = 'done'; }
        else { job.error = message.error; job.status = 'failed'; }
      } catch { job.log.push({ text: line }); }
    }
  });
  child.stderr.on('data', chunk => { const text = String(chunk).trim(); if (text && !/DeprecationWarning|trace-deprecation/.test(text)) job.log.push({ stderr: text.slice(0, 2000) }); });
  child.on('exit', code => { invalidateOverview(); if (job.status === 'running') { job.status = code === 0 ? 'done' : 'failed'; job.error ??= { message: `Process exited with code ${code}` }; } });
  return job;
}

// ---------- Queue worker ----------
let workerBusy = false;
async function workQueue() {
  if (workerBusy) return;
  workerBusy = true;
  try { await runQueue({ writeReport: true }); } catch (error) { console.error('Queue worker:', (error as Error).message); }
  finally { workerBusy = false; }
}
setInterval(() => { void workQueue(); }, 3000).unref();

// ---------- Overview cache (invalidated on any POST mutation or after 15s) ----------
let overviewCache: { at: number; store: string; promise: Promise<Awaited<ReturnType<typeof trainingOverview>>> } | undefined;
const OVERVIEW_TTL_MS = 15_000;
function invalidateOverview() { overviewCache = undefined; }
app.use('/api', (req, _res, next) => { if (req.method !== 'GET') invalidateOverview(); next(); });
function cachedOverview(fresh = false) {
  const store = labDir();
  if (!fresh && overviewCache && overviewCache.store === store && Date.now() - overviewCache.at < OVERVIEW_TTL_MS) {
    return overviewCache.promise;
  }
  const promise = trainingOverview().catch(err => { overviewCache = undefined; throw err; });
  overviewCache = { at: Date.now(), store, promise };
  return promise;
}

// ---------- API ----------
app.get('/api/health', route(async () => ({ ok: true, store: labDir(), isCanonicalDefault: isDefaultLabDir(), canonicalDefault: resolve(DEFAULT_LAB_DIR) })));
app.get('/api/human/summary', route(async req => humanSummary(actorOf(req))));
app.get('/api/human/documents', route(async req => browseHumanDocuments(String(req.query.search ?? ''), String(req.query.institution ?? ''))));
app.get('/api/human/source/:id', route(async req => humanSource(String(req.params.id), String(req.query.hash ?? '') || undefined)));
app.get('/api/human/key/:id', route(async (req, res) => {
  const key = await humanAnswerKey(actorOf(req), String(req.params.id));
  res.attachment('answer-key-' + key.docId + '.json').json(key);
}));
app.post('/api/human/session', route(async req => openHumanSession(actorOf(req), req.body?.filter, req.body?.jobId)));
app.post('/api/human/decision', route(async req => {
  const { actor: _actor, ...decision } = req.body ?? {};
  return saveHumanDecision(actorOf(req), decision);
}));
app.post('/api/human/undo', route(async req => undoHumanDecision(actorOf(req), String(req.body?.id ?? ''))));
app.get('/api/summary', route(async () => {
  const [documents, queue, datasets, models, dedupe] = await Promise.all([listDocuments(), queueStatus(), listDatasets(), listModels(), readDedupeReport()]);
  const f = facets(documents);
  const reviewedDocuments = (f.status.complete ?? 0) + (f.status['in-progress'] ?? 0) + (f.status.flagged ?? 0);
  const unreviewedDocuments = (f.status.unreviewed ?? 0) + (f.status['not-interpreted'] ?? 0);
  const championCount = Object.values(models.champions).filter(Boolean).length;
  return {
    store: labDir(),
    isCanonicalDefault: isDefaultLabDir(),
    canonicalDefault: resolve(DEFAULT_LAB_DIR),
    documents: documents.length,
    uniqueSyllabi: dedupe ? dedupe.canonicalDocumentCount : documents.length,
    reviewedDocuments,
    unreviewedDocuments,
    facets: f,
    queue: { ...queue, workerBusy },
    datasets: datasets.length,
    totalModels: models.models.length,
    championCount,
    models: models.champions,
  };
}));
app.get('/api/overview', route(async req => cachedOverview(req.query.fresh === '1')));
app.get('/api/experiments', route(async () => ({ summary: await summarizeExperiments(), experiments: await listExperiments() })));
app.get('/api/documents', route(async req => {
  const q = req.query as Record<string, string | undefined>;
  const documents = await listDocuments({ institution: q.institution, discipline: q.discipline, status: q.status, format: q.format, search: q.search });
  return { documents, facets: facets(await listDocuments()) };
}));
app.post('/api/documents', route(async req => {
  const body = req.body as { files?: { filename: string; base64: string; relativePath?: string }[]; institution?: string; region?: string; permissionNote?: string; folder?: boolean };
  if (!Array.isArray(body.files) || !body.files.length || body.files.length > 500) throw new LabError('INVALID_INPUT', 'Send 1 to 500 files.');
  const actor = actorOf(req);
  const results: ImportResult[] = [];
  for (const file of body.files) {
    if (typeof file.filename !== 'string' || typeof file.base64 !== 'string') { results.push({ filename: String(file.filename), status: 'rejected', error: 'Malformed upload.' }); continue; }
    results.push(await importDocument(file.filename, Buffer.from(file.base64, 'base64'), {
      actor, institution: body.institution || undefined, region: body.region || undefined, permissionNote: body.permissionNote || undefined,
      source: { kind: body.folder ? 'folder' : 'upload', path: (file.relativePath || file.filename).slice(0, 500) },
    }));
  }
  void workQueue();
  return summarizeImport(results);
}));
app.get('/api/documents/:id', route(async req => reviewView(String(req.params.id), { history: req.query.history === '1' })));
app.get('/api/documents/:id/source', async (req, res) => {
  try {
    const meta = await readMeta(String(req.params.id));
    res.type(meta.format === 'pdf' ? 'application/pdf' : meta.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain; charset=utf-8');
    res.send(await readSource(meta));
  } catch (error) { res.status(404).json({ ok: false, error: { message: (error as Error).message } }); }
});
app.post('/api/documents/:id/ops', route(async req => applyPatch(String(req.params.id), { baseRev: req.body.baseRev, ops: req.body.ops ?? [] }, actorOf(req), req.body.mode)));
app.post('/api/documents/:id/semantic/export', route(async req => semanticBundle({
  docId: String(req.params.id), whole: req.body.whole, kind: req.body.kind, offset: req.body.offset, limit: req.body.limit,
})));
app.post('/api/documents/:id/semantic/grade', route(async req => semanticGradeView(String(req.params.id), req.body.scenario)));
app.post('/api/semantic/import', route(async req => importSemanticResponses(String(req.body.content ?? ''), actorOf(req))));
app.post('/api/documents/:id/meta', route(async req => setMeta(String(req.params.id), req.body.patch ?? {})));
app.post('/api/documents/:id/reinterpret', route(async req => { const r = await enqueue([String(req.params.id)], { force: true }); void workQueue(); return r; }));
app.get('/api/next', route(async () => nextDocument()));
app.get('/api/queue', route(async () => ({ ...(await queueStatus()), workerBusy })));
app.post('/api/queue/retry', route(async () => { const r = await retryFailed(); void workQueue(); return r; }));

app.get('/api/datasets', route(async () => ({ datasets: await listDatasets(), splits: await checkSplits() })));
app.post('/api/datasets', route(async req => buildDataset({ minVerification: req.body.minVerification === 'independently-validated' ? 'independently-validated' : 'verified', requireHuman: !!req.body.requireHuman })));
app.get('/api/datasets/:version', route(async req => readManifest(String(req.params.version))));
app.get('/api/datasets/:version/export', async (req, res) => {
  const dir = await mkdtemp(join(tmpdir(), 'lab-export-'));
  try { const path = join(dir, `${req.params.version}.zip`); await exportDataset(String(req.params.version), path); res.download(path, () => { void rm(dir, { recursive: true, force: true }); }); }
  catch (error) { await rm(dir, { recursive: true, force: true }); res.status(404).json({ ok: false, error: { message: (error as Error).message } }); }
});
app.get('/api/splits', route(async () => readSplits()));

app.post('/api/jobs/train', route(async req => {
  if (req.body.all === true) return startJob('train-all', ['train-all', ...(req.body.datasetVersion ? ['--dataset', String(req.body.datasetVersion)] : [])]);
  const task = taskParam(req.body.task);
  return startJob('train', ['train', '--task', task, ...(req.body.datasetVersion ? ['--dataset', String(req.body.datasetVersion)] : [])]);
}));
app.post('/api/jobs/evaluate', route(async req => {
  const split = ['validation', 'test'].includes(req.body.split) ? String(req.body.split) : 'validation';
  if (req.body.kind === 'interpreter') return startJob('evaluate-interpreter', ['evaluate', '--interpreter', '--split', split]);
  if (req.body.kind === 'semantic-audit') return startJob('semantic-audit', ['semantic', 'evaluate', '--split', split]);
  const task = taskParam(req.body.task);
  return startJob('evaluate-model', ['evaluate', '--task', task, '--model', String(req.body.model ?? 'champion'), '--split', split]);
}));
app.get('/api/jobs/:id', route(async req => { const job = jobs.get(String(req.params.id)); if (!job) throw new LabError('NOT_FOUND', 'No such job.'); return job; }));
app.get('/api/jobs', route(async () => [...jobs.values()].slice(-20).reverse().map(({ log, ...j }) => ({ ...j, logLines: log.length }))));

app.get('/api/evaluations', route(async () => (await listRuns()).slice(0, 50)));
app.get('/api/evaluations/:id', route(async req => readJson(labPath('evaluations', `${String(req.params.id).replace(/[^\w.-]/g, '')}.json`))));

app.get('/api/models', route(async () => listModels()));
app.get('/api/models/:task/:version', route(async req => showModel(taskParam(req.params.task), String(req.params.version))));
app.get('/api/models/:task/:version/gate', route(async req => promotionGate(taskParam(req.params.task), String(req.params.version))));
app.get('/api/models/:task/compare/:a/:b', route(async req => compareModels(taskParam(req.params.task), String(req.params.a), String(req.params.b))));
app.post('/api/models/:task/:version/promote', route(async req => promote(taskParam(req.params.task), String(req.params.version), actorOf(req), { force: !!req.body.force, reason: req.body.reason })));
app.post('/api/models/:task/rollback', route(async req => rollback(taskParam(req.params.task), actorOf(req), req.body.reason)));
app.get('/api/models/:task/:version/export', async (req, res) => {
  const dir = await mkdtemp(join(tmpdir(), 'lab-model-'));
  try { const path = join(dir, `${req.params.version}.zip`); await exportModel(taskParam(req.params.task), String(req.params.version), path); res.download(path, () => { void rm(dir, { recursive: true, force: true }); }); }
  catch (error) { await rm(dir, { recursive: true, force: true }); res.status(404).json({ ok: false, error: { message: (error as Error).message } }); }
});

app.post('/api/batch/export', route(async req => {
  const out = labPath('batches', `export-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  return exportBatch({ out, limit: Number(req.body.limit) || 50 });
}));
app.post('/api/batch/import', route(async req => {
  const dir = await mkdtemp(join(tmpdir(), 'lab-batch-'));
  try {
    const path = join(dir, 'responses.jsonl');
    await (await import('node:fs/promises')).writeFile(path, String(req.body.content ?? ''));
    return await importBatch(path, actorOf(req));
  } finally { await rm(dir, { recursive: true, force: true }); }
}));

// ---------- UI ----------
let vite: import('vite').ViteDevServer | undefined;
if (development) {
  const { createServer: createVite } = await import('vite');
  vite = await createVite({ configFile: resolve('training-lab/vite.config.ts'), server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const dist = resolve('training-lab/dist');
  app.use(express.static(dist));
  app.use(async (_req, res) => { res.type('html').send(await readFile(join(dist, 'index.html'), 'utf8').catch(() => 'The Training Lab UI is not built. Run npm run lab:build.')); });
}

const server = createServer(app);
server.listen(port, '127.0.0.1');
try { await once(server, 'listening'); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') { console.error(`Port ${port} is in use. Is the Training Lab already running? Set LAB_PORT to use another port.`); process.exit(1); }
  throw error;
}
console.log(`Motion Training Lab: http://127.0.0.1:${port}  (store ${labDir()})`);
void workQueue();
const stop = () => { server.close(); void vite?.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
