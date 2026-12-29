import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluationOnlySource, importDocument, readAnnotation, readMeta } from '../training-lab/core/corpus';
import { enqueue, readQueue, runQueue } from '../training-lab/core/queue';
import { applyPatch, readHistory, verificationOf } from '../training-lab/core/review';
import { migrate } from '../training-lab/core/migrations';
import { assignSplits, checkSplits, readSplits } from '../training-lab/core/splits';
import { fitVectorizer, transform, vectorDimension } from '../training-lab/core/learn/tfidf';
import { trainLogistic, softmaxScores } from '../training-lab/core/learn/logistic';
import { predict, type ModelArtifact } from '../training-lab/core/learn/predict';
import { train, loadModel } from '../training-lab/core/train';
import { championOf, promote, rollback, reproduce } from '../training-lab/core/registry';
import { importBatch } from '../training-lab/core/batch';
import { buildDataset } from '../training-lab/core/dataset';
import { LAB_SCHEMA_VERSION, type Actor } from '../training-lab/core/schemas';
import { labPath, stableHash, withLock, writeJson } from '../training-lab/core/storage';

const human: Actor = { type: 'human', id: 'alex' };
const human2: Actor = { type: 'human', id: 'sam' };
const fresh = async () => { process.env.LAB_DIR = await mkdtemp(join(tmpdir(), 'motion-lab-test-')); return process.env.LAB_DIR; };
const syllabus = (code: string, extra = '') => Buffer.from(`${code} Introduction to History\nFall 2025\nInstructor: Dr. Jane Smith  Email: jsmith@example.edu\nAssessment\nEssay 1 (20%) due October 3, 2025\nMidterm Test (25%) on October 30, 2025\nFinal Exam (35%) during the exam period\n${extra}`);

test('training lab: stale locks are recovered and writes are atomic', async () => {
  const dir = await fresh();
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '.lock'), JSON.stringify({ pid: 999999, host: hostname(), at: new Date().toISOString() }));
  const value = await withLock(async () => { await writeJson(join(dir, 'x.json'), { a: 1 }); return 'locked'; }, 2000);
  assert.equal(value, 'locked');
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'x.json'), 'utf8')), { a: 1 });
  // Re-entrant within one call chain, serialized across concurrent calls.
  const order: number[] = [];
  await Promise.all([1, 2, 3].map(n => withLock(async () => { await withLock(async () => order.push(n)); })));
  assert.deepEqual(order.sort(), [1, 2, 3]);
});

test('training lab: imports are deduplicated by hash and invalid files rejected', async () => {
  await fresh();
  const bytes = syllabus('HIST 2A03');
  const first = await importDocument('a.txt', bytes, { actor: human, enqueue: false });
  const second = await importDocument('copy.txt', bytes, { actor: human, enqueue: false });
  assert.equal(first.status, 'imported');
  assert.equal(second.status, 'duplicate');
  assert.equal(second.duplicateOf, first.docId);
  assert.equal((await importDocument('x.pdf', Buffer.from('not a pdf'), { actor: human })).status, 'rejected');
  assert.equal((await importDocument('x.exe', bytes, { actor: human })).status, 'rejected');
});

test('training lab: an interrupted queue resumes without losing completed work', async () => {
  await fresh();
  const a = await importDocument('a.txt', syllabus('HIST 2A03'), { actor: human });
  const b = await importDocument('b.txt', syllabus('PHIL 1B03'), { actor: human });
  // Simulate a worker that crashed while processing job b.
  const queue = await readQueue();
  const job = queue.jobs.find(j => j.docId === b.docId)!;
  Object.assign(job, { status: 'running', worker: `${hostname()}:999999`, attempts: 1 });
  await writeJson(labPath('queue.json'), queue);
  const first = await runQueue({ limit: 1, writeReport: false });
  assert.equal(first.processed, 1);
  const report = await runQueue({ writeReport: false });
  assert.equal(report.failed, 0);
  const done = (await readQueue()).jobs.filter(j => j.status === 'done').map(j => j.docId).sort();
  assert.deepEqual(done, [a.docId!, b.docId!].sort());
  assert.ok(await readAnnotation(a.docId!));
  assert.equal((await enqueue([a.docId!])).added, 0, 'completed documents are not re-queued unless forced');
});

test('training lab: revisions, conflicts and provenance rules', async () => {
  await fresh();
  const { docId } = await importDocument('a.txt', syllabus('HIST 2A03'), { actor: human });
  await runQueue({ writeReport: false });
  const annotation = (await readAnnotation(docId!))!;
  const essay = annotation.records.find(r => r.kind === 'assessment' && /essay/i.test(String(r.value.title)))!;
  assert.ok(essay, 'interpreter proposed the essay');
  await assert.rejects(applyPatch(docId!, { baseRev: 5, ops: [{ op: 'approveRecord', recordId: essay.id }] }, human), /changed/);
  await assert.rejects(applyPatch(docId!, { ops: [{ op: 'approveRecord', recordId: essay.id }] }, { type: 'external-ai', id: 'x' }, 'verify'), /cannot verify/);
  // External AI and agents (by default) only propose.
  await applyPatch(docId!, { ops: [{ op: 'correctField', recordId: essay.id, field: 'weightPercent', value: 30 }] }, { type: 'external-ai', id: 'x' });
  let record = (await readAnnotation(docId!))!.records.find(r => r.id === essay.id)!;
  assert.equal(record.fields.weightPercent, 'pending');
  assert.equal(verificationOf(record), 'proposed');
  await applyPatch(docId!, { ops: [{ op: 'correctField', recordId: essay.id, field: 'weightPercent', value: 20 }, { op: 'approveRecord', recordId: essay.id }] }, human);
  record = (await readAnnotation(docId!))!.records.find(r => r.id === essay.id)!;
  assert.equal(verificationOf(record), 'verified');
  await applyPatch(docId!, { ops: [{ op: 'approveRecord', recordId: essay.id }] }, human);
  assert.equal(verificationOf((await readAnnotation(docId!))!.records.find(r => r.id === essay.id)!), 'verified', 'the same actor twice is not independent');
  await applyPatch(docId!, { ops: [{ op: 'approveRecord', recordId: essay.id }] }, human2);
  assert.equal(verificationOf((await readAnnotation(docId!))!.records.find(r => r.id === essay.id)!), 'independently-validated');
  await applyPatch(docId!, { ops: [{ op: 'correctField', recordId: essay.id, field: 'dueDate', value: '2025-10-04' }] }, { type: 'agent', id: 'claude' }, 'verify');
  assert.equal(verificationOf((await readAnnotation(docId!))!.records.find(r => r.id === essay.id)!), 'disputed');
  const history = await readHistory(docId!);
  const final = (await readAnnotation(docId!))!;
  assert.equal(history.length, final.rev);
  assert.ok(history.every((h, i) => h.rev === i + 1));
});

test('training lab: a newer interpretation replaces untouched proposals but never reviewed work', async () => {
  await fresh();
  const untouched = await importDocument('a.txt', syllabus('HIST 2A03'), { actor: human });
  const reviewed = await importDocument('b.txt', syllabus('PHIL 1B03'), { actor: human });
  await runQueue({ writeReport: false });
  const first = (await readAnnotation(reviewed.docId!))!;
  await applyPatch(reviewed.docId!, { ops: [{ op: 'approveRecord', recordId: first.records[0].id }] }, human);
  // Simulate annotations created by an older interpreter version.
  for (const docId of [untouched.docId!, reviewed.docId!]) {
    const path = labPath('documents', docId, 'annotation.json');
    const old = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...old, baseInterpretation: { ...old.baseInterpretation, hash: 'older' }, records: old.records.slice(0, 1) }));
  }
  await enqueue([untouched.docId!, reviewed.docId!], { force: true });
  await runQueue({ writeReport: false });
  const refreshed = (await readAnnotation(untouched.docId!))!;
  assert.notEqual(refreshed.baseInterpretation?.hash, 'older');
  assert.ok(refreshed.records.length > 1);
  const kept = (await readAnnotation(reviewed.docId!))!;
  assert.equal(kept.baseInterpretation?.hash, 'older');
  assert.equal(kept.records.length, 1);
});

test('training lab: migrations upgrade old files and refuse newer schemas', () => {
  const upgraded = migrate<{ schemaVersion: number; sections: unknown[]; records: { verifiedBy: unknown[] }[] }>('annotation', { docId: 'd', rev: 0, status: 'unreviewed', records: [{ id: 'r' }] });
  assert.equal(upgraded.schemaVersion, LAB_SCHEMA_VERSION);
  assert.deepEqual(upgraded.sections, []);
  assert.deepEqual(upgraded.records[0].verifiedBy, []);
  assert.throws(() => migrate('annotation', { schemaVersion: LAB_SCHEMA_VERSION + 1 }), /supports up to/);
});

test('training lab: related documents share a split and test groups are locked', async () => {
  await fresh();
  const a = await importDocument('a.txt', syllabus('HIST 2A03'), { actor: human, institution: 'Example U' });
  const b = await importDocument('b.txt', syllabus('HIST 2A03', 'Updated version with one more line about readings.'), { actor: human, institution: 'Example U' });
  for (const code of ['PHIL 1B03', 'CHEM 1A03', 'MATH 1Z04', 'ECON 2B03']) await importDocument(`${code}.txt`, Buffer.from(`${code}\nFall 2025\n${code} unique wording ${code.repeat(20)}\nQuiz 1 (10%) due October 1, 2025`), { actor: human, institution: 'Example U' });
  await runQueue({ writeReport: false });
  await assignSplits();
  const splits = await readSplits();
  assert.equal(splits.docGroup[a.docId!], splits.docGroup[b.docId!], 'same course offerings are grouped');
  assert.ok(Object.values(splits.groups).filter(g => g.split === 'test').every(g => g.locked));
  const before = JSON.stringify(splits.docGroup);
  await assignSplits();
  assert.equal(JSON.stringify((await readSplits()).docGroup), before, 'assignments are frozen');
  assert.equal((await checkSplits()).ok, true);
});

test('training lab: the learner is deterministic and artifacts reload with identical predictions', () => {
  const data = Array.from({ length: 60 }, (_, i) => ({ tokens: i % 2 ? ['L:due', `W:${i % 5}`] : ['L:released', `W:${i % 7}`], numeric: [i % 3, i / 60] }));
  const ys = data.map((_, i) => i % 2);
  const run = () => {
    const v = fitVectorizer(data, ['a', 'b']);
    const model = trainLogistic(data.map(d => transform(v, d)), ys, ['release', 'deadline'], vectorDimension(v), { C: 1, epochs: 80, learningRate: 0.05, classWeight: 'balanced' });
    return { v, model };
  };
  const one = run(), two = run();
  assert.equal(stableHash(one), stableHash(two));
  const reloaded = JSON.parse(JSON.stringify(one));
  const probe = { tokens: ['L:due'], numeric: [1, 0.5] };
  assert.deepEqual(softmaxScores(reloaded.model, transform(reloaded.v, probe)), softmaxScores(one.model, transform(one.v, probe)));
  assert.equal(softmaxScores(one.model, transform(one.v, probe))[1] > 0.5, true);
});

async function syntheticDataset(baselinePerfect: boolean) {
  const version = baselinePerfect ? 'ds-synthetic-perfect' : 'ds-synthetic';
  const dir = labPath('datasets', version);
  const examples = [];
  for (let i = 0; i < 120; i++) {
    const label = i % 2 ? 'deadline' : 'release';
    const split = i < 70 ? 'train' : i < 100 ? 'validation' : 'test';
    const word = label === 'deadline' ? 'due' : 'released';
    examples.push({ id: `d${i}:x`, docId: `d${i % 10}`, task: 'date-role', split, label, baseline: baselinePerfect ? label : 'deadline',
      labelSource: { kind: 'explicit', verification: 'verified', actors: ['human:alex'] },
      input: { rowIndex: i, date: '2025-10-01', page: 1, text: `Item ${i} ${word} Oct 1`, before: `Item ${i} ${word} `, after: 'Oct 1', previous: '', heading: 'Schedule', cellText: '', cellRole: 'none', pageFraction: 0.5, isTable: false, datesInRow: 1, position: 0.5 } });
  }
  await writeFile(join(await mkdir(dir, { recursive: true }).then(() => dir), 'date-role.jsonl'), examples.map(e => JSON.stringify(e)).join('\n') + '\n');
  await writeFile(join(dir, 'section-kind.jsonl'), '');
  await writeFile(join(dir, 'documents.jsonl'), '');
  await writeJson(join(dir, 'manifest.json'), { schemaVersion: 1, version, createdAt: new Date().toISOString(), codeCommit: 'test', policy: { minVerification: 'verified', requireHuman: false }, documents: [], counts: {}, actorMix: {}, verificationMix: {}, splitsUpdatedAt: '', contentHash: version });
  return version;
}

test('training lab: training is reproducible, the gate refuses a model that does not beat the interpreter, rollback restores', async () => {
  await fresh();
  const weak = await syntheticDataset(false);
  const trained = await train({ task: 'date-role', datasetVersion: weak, grid: [1], epochs: 60 });
  assert.ok(trained.metrics.validation!.model.macroF1 > trained.metrics.validation!.baseline.macroF1);
  const reloaded = await loadModel('date-role', trained.artifact.modelVersion);
  const input = { rowIndex: 0, date: '2025-10-01', page: 1, text: 'Essay due Oct 1', before: 'Essay due ', after: 'Oct 1', previous: '', heading: '', cellText: '', cellRole: 'none', pageFraction: 0.5, isTable: false, datesInRow: 1, position: 0.4 };
  assert.deepEqual(predict(reloaded as ModelArtifact, input), predict(trained.artifact, input));
  assert.equal((await reproduce('date-role', trained.artifact.modelVersion)).reproduced, true);
  assert.equal((await promote('date-role', trained.artifact.modelVersion, human)).promoted, true);
  // On a dataset where the interpreter is already perfect, a new model cannot pass the gate.
  const perfect = await syntheticDataset(true);
  const other = await train({ task: 'date-role', datasetVersion: perfect, grid: [0.3], epochs: 40 });
  await writeFile(labPath('datasets', weak, 'manifest.json'), JSON.stringify({ ...JSON.parse(await readFile(labPath('datasets', weak, 'manifest.json'), 'utf8')), createdAt: '2000-01-01T00:00:00.000Z' }));
  const refused = await promote('date-role', other.artifact.modelVersion, human);
  assert.equal(refused.promoted, false);
  assert.ok(refused.gate.checks.some(c => !c.passed && c.check === 'beats interpreter baseline'));
  await assert.rejects(promote('date-role', other.artifact.modelVersion, human, { force: true }), /requires --reason/);
  assert.equal((await promote('date-role', other.artifact.modelVersion, human, { force: true, reason: 'test override' })).promoted, true);
  assert.equal(await championOf('date-role'), other.artifact.modelVersion);
  assert.equal((await rollback('date-role', human)).champion, trained.artifact.modelVersion);
});

test('training lab: a source for local evaluation stays available for document review and cannot enter a fit', async () => {
  await fresh();
  const {docId} = await importDocument('outline.txt', syllabus('ARTH 121'), {
    actor:human, permissionNote:'Local source-grounded evaluation only.',
  });
  assert.ok(docId);
  const meta = await readMeta(docId);
  for (const note of [
    'Previously cached evaluation corpus (public outlines and owner-provided syllabi)',
    'Publicly posted outline (already in evaluation/syllabus-sources.json).',
  ]) assert.equal(evaluationOnlySource({ ...meta, source: { ...meta.source, permissionNote: note } }), true);
  assert.equal(evaluationOnlySource({ ...meta, source: { ...meta.source, permissionNote: 'Publicly posted university department syllabus.' } }), false);
  await runQueue({writeReport:false});
  const annotation = (await readAnnotation(docId))!;
  const record = annotation.records.find(row => row.kind === 'assessment')!;
  await applyPatch(docId, {ops:[{op:'approveRecord',recordId:record.id}]}, human);
  const dataset = await buildDataset();
  assert.ok(dataset.manifest.documents.some(row => row.docId === docId));
  assert.ok(dataset.evaluationOnlyTrainDocs.includes(docId));
  const version = await syntheticDataset(false);
  const path = labPath('datasets',version,'date-role.jsonl');
  const text = await readFile(path,'utf8');
  await writeFile(path,text.replace('"docId":"d0"', `"docId":"${docId}"`));
  await assert.rejects(train({task:'date-role',datasetVersion:version,epochs:5}), /permit evaluation only/);
});

test('training lab: malformed batch responses are rejected atomically and imports stay proposals', async () => {
  const dir = await fresh();
  const { docId } = await importDocument('a.txt', syllabus('HIST 2A03'), { actor: human });
  await runQueue({ writeReport: false });
  const record = (await readAnnotation(docId!))!.records.find(r => r.kind === 'assessment')!;
  const bad = join(dir, 'bad.jsonl');
  await writeFile(bad, [JSON.stringify({ itemId: 'x', docId, recordId: record.id, decision: 'approve' }), JSON.stringify({ itemId: 'y', docId, decision: 'correct' })].join('\n'));
  await assert.rejects(importBatch(bad, { type: 'external-ai', id: 'model' }), /nothing was imported/);
  assert.equal((await readAnnotation(docId!))!.rev, 0);
  const good = join(dir, 'good.jsonl');
  await writeFile(good, JSON.stringify({ itemId: 'x', docId, recordId: record.id, decision: 'correct', fields: { weightPercent: 21 }, confidence: 0.6 }));
  const result = await importBatch(good, { type: 'external-ai', id: 'model' });
  assert.equal(result.results[0].applied, 1);
  const after = (await readAnnotation(docId!))!.records.find(r => r.id === record.id)!;
  assert.equal(after.value.weightPercent, 21);
  assert.equal(after.fields.weightPercent, 'pending');
  assert.equal(verificationOf(after), 'proposed');
  // Proposals never enter a dataset under the default (verified) policy.
  const { manifest } = await buildDataset();
  assert.equal(manifest.documents.find(d => d.docId === docId)?.usableForDocumentEval, false);
});

test('training lab: the collector honours robots.txt groups', async () => {
  const { parseRobots } = await import('../training-lab/collect/collect');
  assert.deepEqual(parseRobots('User-agent: Googlebot\nDisallow: /g\n\nUser-agent: *\nDisallow: /private\nAllow: /\n# Disallow: /x'), ['/private']);
  assert.deepEqual(parseRobots('User-agent: a\nUser-agent: *\nDisallow: /both\n'), ['/both']);
  assert.deepEqual(parseRobots('User-agent: *\nDisallow:\n'), []);
});

test('training lab: macro-F1 averages over gold classes so systems share a denominator', async () => {
  const { classification } = await import('../training-lab/core/metrics');
  const gold = ['a', 'a', 'b'];
  const one = classification(gold, ['a', 'c', 'b'], ['a', 'b', 'c']);
  const two = classification(gold, ['a', 'a', 'a'], ['a', 'b', 'c']);
  assert.deepEqual(one.confusion.labels, ['a', 'b', 'c']);
  assert.ok(Math.abs(one.macroF1 - (2 / 3 + 1) / 2) < 1e-3);
  assert.ok(Math.abs(two.macroF1 - (0.8 + 0) / 2) < 1e-3);
});
