import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { activeFocusQueue, applyReviewBatch } from '../training-lab/core/active';
import { importDocument, readAnnotation } from '../training-lab/core/corpus';
import { buildDataset, readExamples } from '../training-lab/core/dataset';
import { analyzeCorpusDuplicates, canonicalCourseCode, normalizedTextHash } from '../training-lab/core/dedupe';
import { countCriticalErrors, diagnoseModel } from '../training-lab/core/diagnostics';
import { listExperiments, recordExperiment, summarizeExperiments } from '../training-lab/core/experiments';
import { calibrateTemperature, softmaxFromLogits, trainSquaredHingeSVM } from '../training-lab/core/learn/logistic';
import { predict } from '../training-lab/core/learn/predict';
import { fitVectorizer, transform, vectorDimension } from '../training-lab/core/learn/tfidf';
import { runQueue } from '../training-lab/core/queue';
import { reproduce } from '../training-lab/core/registry';
import { applyPatch } from '../training-lab/core/review';
import { assignSplits, checkSplits, readSplits } from '../training-lab/core/splits';
import { labPath, writeJson } from '../training-lab/core/storage';
import { train } from '../training-lab/core/train';
import { featurizeTeaching, type SemanticInput } from '../training-lab/core/tasks/semantic';

const actor = { type: 'agent', id: 'test-researcher' } as const;

test('teaching schedule features preserve an office-hours header across bare weekly slots', () => {
  const slot = 'Wednesdays: 10 – 11:40 a.m.';
  const input: SemanticInput = {
    anchors: [slot], context: ['Office Hours', 'Mondays 14:00–15:00', slot], headings: ['Office Hours'],
    columnRoles: [], pageSpan: 0, rowSpan: 0, cellCount: 1,
  };
  const hasOfficeSlot = (value: SemanticInput) => featurizeTeaching(value).tokens.includes('SLOT:office-hours');
  assert.equal(hasOfficeSlot(input), true);
  assert.equal(hasOfficeSlot({ ...input, headings: [], context: [slot] }), false);
  assert.equal(hasOfficeSlot({ ...input, context: ['Office Hours', 'Tutorial Schedule', slot] }), false);
  assert.equal(hasOfficeSlot({ ...input, anchors: ['Lecture Time: ' + slot] }), false);

  const inline = 'Student Hours: Fridays, 2 to 3 pm';
  assert.equal(hasOfficeSlot({ ...input, anchors: [inline], headings: [], context: [inline] }), true);
  const date = 'Friday 4–16';
  assert.equal(hasOfficeSlot({ ...input, anchors: [date], context: ['Office Hours', date] }), false);
});

async function isolated(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-lab-intel-'));
  const prev = process.env.LAB_DIR;
  process.env.LAB_DIR = dir;
  try { await fn(dir); }
  finally {
    if (prev === undefined) delete process.env.LAB_DIR;
    else process.env.LAB_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('dedupe: canonical course codes strip sections, detect exact-text clones, block screened-out reimports, and keep verified records', async () => isolated(async () => {
  assert.equal(canonicalCourseCode('BUSI 2501CDE'), 'BUSI2501');
  assert.equal(canonicalCourseCode('BUSI-2501AB'), 'BUSI2501');
  assert.equal(canonicalCourseCode(undefined, 'COMM-2FA3-C02-C07-Tome.pdf'), 'COMM2FA3');
  assert.equal(canonicalCourseCode('COMMERCE 2FA3'), 'COMM2FA3');
  assert.equal(normalizedTextHash('Page 1 of 3\nHello   World!'), normalizedTextHash('hello world'));

  const baseText = 'BUSI 2501A Introduction to Finance\nFall 2026\nInstructor: Prof. Pat Lee  plee@example.edu\nAssessment\nMidterm Exam 40% due October 20, 2026\nFinal Exam 60% during the exam period\n';
  const copy1 = await importDocument('BUSI2501A.txt', Buffer.from(baseText), { actor, institution: 'Test U' });
  // Cosmetically different whitespace & page number, different sha256, identical normalized text:
  const copy2 = await importDocument('BUSI2501B.txt', Buffer.from(`${baseText}\nPage 1 of 1\n   `), { actor, institution: 'Test U' });
  assert.equal(copy1.status, 'imported');
  assert.equal(copy2.status, 'imported');
  await runQueue({ writeReport: false });

  // Verify copy2 gets chosen as canonical once it holds verified review work (preserving history & records!)
  await applyPatch(copy2.docId!, { ops: [{ op: 'labelDateMention', id: '4:2026-10-20', label: 'deadline' }] }, actor, 'verify');
  const report = await analyzeCorpusDuplicates({ write: true });
  assert.equal(report.clusters.length, 1);
  assert.equal(report.clusters[0].canonicalDocId, copy2.docId);
  assert.deepEqual(report.redundantDocIds, [copy1.docId]);
  assert.equal((await readAnnotation(copy1.docId!))?.docId, copy1.docId, 'redundant copy metadata and records are preserved');

  // Previously screened-out documents are rejected on re-import
  const blockedBytes = Buffer.from('Unrelated administrative handbook 2020');
  const { sha256 } = await import('../training-lab/core/storage');
  const blockedId = sha256(blockedBytes).slice(0, 16);
  await writeJson(labPath('corpus-screening.json'), [{ id: blockedId, filename: 'handbook.txt', reason: 'unrelated file from an index' }]);
  const blocked = await importDocument('handbook.txt', blockedBytes, { actor, enqueue: false });
  assert.equal(blocked.status, 'rejected');
  assert.match(blocked.error ?? '', /Previously screened out/);

  // Same canonical course across sections links in splits even when course code is only in filename
  const secA = await importDocument('ECON-2101A-Smith.txt', Buffer.from('Intro Macroeconomics\nFall 2026\nUnique body A '.repeat(12) + '\nQuiz 1 due Oct 1, 2026'), { actor, institution: 'Test U' });
  const secB = await importDocument('ECON-2101CDE-Smith.txt', Buffer.from('Intro Macroeconomics\nFall 2026\nUnique body B '.repeat(12) + '\nQuiz 1 due Oct 2, 2026'), { actor, institution: 'Test U' });
  await runQueue({ writeReport: false });
  await assignSplits();
  const splits = await readSplits();
  assert.equal(splits.docGroup[secA.docId!], splits.docGroup[secB.docId!]);
  assert.equal((await checkSplits()).ok, true);
}));

test('active learning & batch review: excludes locked test split and applies multi-doc verified patches atomically', async () => isolated(async () => {
  const { reserveInstitution } = await import('../training-lab/core/splits');
  await reserveInstitution('Holdout U');
  const corpora = [
    ['HIST 101', 'Inst A', 'Medieval Europe feudalism guilds chronicles manuscripts cathedral architecture monastic reform'],
    ['MATH 202', 'Inst A', 'Linear algebra eigenvalues vector spaces determinants orthogonality singular decomposition matrices'],
    ['CHEM 303', 'Inst B', 'Organic synthesis stereochemistry spectroscopy alkenes carbonyl reactions catalysis equilibrium'],
    ['PHYS 404', 'Inst B', 'Quantum mechanics hamiltonian operators wavefunctions perturbation tunneling angular momentum'],
    ['BIOL 105', 'Holdout U', 'Cellular genetics transcription ribosomes mitochondria photosynthesis evolutionary ecology'],
  ] as const;
  const ids: string[] = [];
  for (const [code, inst, body] of corpora) {
    const res = await importDocument(`${code}.txt`, Buffer.from(`${code} Course\nFall 2026\n${body}\nAssignment 1 released September 15, 2026 and due October 10, 2026 (25%)\nMidterm Exam on October 25, 2026 (35%)\n`), { actor, institution: inst });
    ids.push(res.docId!);
  }
  await runQueue({ writeReport: false });
  await assignSplits();
  const splits = await readSplits();
  const testDocs = new Set(ids.filter(id => splits.groups[splits.docGroup[id]].split === 'test'));
  const devDocs = ids.filter(id => !testDocs.has(id));
  assert.ok(testDocs.size >= 1 && devDocs.length >= 2);

  const queue = await activeFocusQueue({ task: 'date-role', split: 'both', limit: 20 });
  assert.ok(queue.items.length > 0);
  assert.ok(queue.items.every(item => !testDocs.has(item.docId)), 'active queue never surfaces locked test documents');

  // Batch review rejects locked test docs before writing anything
  const testId = [...testDocs][0];
  await assert.rejects(
    applyReviewBatch([
      { docId: devDocs[0], ops: [{ op: 'labelDateMention', id: queue.items.find(x => x.docId === devDocs[0])!.itemId, label: 'deadline' }] },
      { docId: testId, ops: [{ op: 'labelDateMention', id: '0:2026-10-10', label: 'deadline' }] },
    ], actor, 'verify'),
    (err: { message: string; details?: { error: string }[] }) => /Batch pre-validation failed/.test(err.message) && /locked test split/.test(err.details?.[0]?.error ?? ''),
  );

  // Batch review applies verified patches across dev docs cleanly
  const firstDev = queue.items.find(x => x.docId === devDocs[0])!;
  const applied = await applyReviewBatch([
    { docId: firstDev.docId, ops: [{ op: 'labelDateMention', id: firstDev.itemId, label: 'deadline' }] },
  ], actor, 'verify');
  assert.equal(applied.appliedDocuments, 1);
  assert.equal(applied.totalOpsApplied, 1);
}));

test('learner intelligence: field-weighted TF-IDF, linear-SVM, OOF temperature calibration, diagnostics, reproducibility, and experiment log', async () => isolated(async () => {
  // Unit check: linear-svm + field-weighted TF-IDF + temperature calibration
  const feats = Array.from({ length: 40 }, (_, i) => ({
    tokens: i % 2 ? ['T:midterm', 'CUE:t_midterm', 'C:noise', 'C:syllabus', 'C:policy'] : ['T:quiz', 'CUE:t_quiz', 'C:noise', 'C:syllabus', 'C:policy'],
    numeric: [i % 2, 1],
  }));
  const ys = feats.map((_, i) => i % 2);
  const vec = fitVectorizer(feats, ['a', 'b'], 1, 0.5, { T: 1.5, CUE: 1.4, C: 0.3 });
  const xs = feats.map(f => transform(vec, f));
  const svm = trainSquaredHingeSVM(xs, ys, ['quiz', 'midterm'], vectorDimension(vec), { C: 3, epochs: 80, learningRate: 0.05, classWeight: 'sqrt-balanced' });
  const temp = calibrateTemperature(xs.map(x => [-(x.values[0] ?? 0), x.values[0] ?? 0]), ys);
  assert.ok(temp > 0 && temp <= 5);
  assert.equal(softmaxFromLogits([2, -2], temp).length, 2);
  assert.ok(svm.weights[1].some(w => w !== 0));

  // Synthetic dataset exercising grouped CV, calibration, reproduce, diagnostics, and experiment tracking
  const version = 'ds-intel-test';
  const dir = labPath('datasets', version);
  await mkdir(dir, { recursive: true });
  const examples = [];
  for (let i = 0; i < 120; i++) {
    const label = i % 3 === 0 ? 'deadline' : i % 3 === 1 ? 'release' : 'other';
    const split = i < 84 ? 'train' : 'validation';
    const text = label === 'deadline' ? 'Assignment due October 10 at 11:59pm'
      : label === 'release' ? 'Quiz 1 opens October 1 at 6:00am'
      : 'For example, opt out of access by September 18 effective policy';
    examples.push({
      id: `doc${i % 12}:r${i}`, docId: `doc${i % 12}`, task: 'date-role', split, label, baseline: 'other',
      labelSource: { kind: 'explicit', verification: 'verified', actors: ['agent:test'] },
      input: { rowIndex: i, date: '2026-10-10', page: 1, text, before: text.slice(0, 22), after: text.slice(22), previous: '', heading: 'Schedule', cellText: '', cellRole: 'none', pageFraction: 0.5, isTable: i % 2 === 0, datesInRow: 1, position: 0.4, outsideDays: 0 },
    });
  }
  await writeFile(join(dir, 'date-role.jsonl'), examples.map(e => JSON.stringify(e)).join('\n') + '\n');
  await writeFile(join(dir, 'documents.jsonl'), '');
  await writeJson(join(dir, 'manifest.json'), { schemaVersion: 1, version, createdAt: new Date().toISOString(), codeCommit: 'test', policy: { minVerification: 'verified', requireHuman: false }, documents: [], counts: {}, actorMix: {}, verificationMix: {}, splitsUpdatedAt: '', contentHash: version });

  const trained = await train({ task: 'date-role', datasetVersion: version, grid: [1, 3], epochs: 80 });
  assert.equal(trained.artifact.selection.method, 'grouped-cv');
  assert.equal(trained.artifact.calibration?.method, 'oof-temperature');
  assert.ok(trained.metrics.validation!.model.macroF1 > 0.9);
  const rep = await reproduce('date-role', trained.artifact.modelVersion);
  assert.equal(rep.reproduced, true);

  const diag = await diagnoseModel({ task: 'date-role', version: trained.artifact.modelVersion, datasetVersion: version });
  assert.equal(diag.abstentionCurve.length, 6);
  assert.equal(diag.byStructure.length, 2);
  assert.equal(countCriticalErrors('date-role', ['other', 'deadline'], ['deadline', 'other']).total, 2);
  assert.equal(predict(trained.artifact, examples[0].input).label, examples[0].label);

  await recordExperiment({
    iteration: 1, title: 'Unit test experiment', hypothesis: 'Test persistence', changes: ['svm'],
    datasetVersion: version, outcome: 'kept',
    tasks: { 'date-role': { modelVersion: trained.artifact.modelVersion, baselineF1: 0.3, modelF1: diag.modelMetrics.macroF1, gatePassed: true } },
    findings: ['Worked'], bottlenecks: [], nextStep: 'Done',
  });
  assert.equal((await listExperiments()).length, 1);
  assert.equal((await summarizeExperiments()).bestByTask['date-role'].modelVersion, trained.artifact.modelVersion);
}));

test('upstream date collision fixes: week numbers, adjacent weights, and Month-Day ranges do not hallucinate 2-digit years', async () => {
  const { syllabusDates } = await import('../server/features/academic/syllabusDates');
  const winter26 = { semester: { id: 'w26', label: 'Winter 2026', start: '2026-01-01', end: '2026-04-30' } } as never;
  const fall26 = { semester: { id: 'f26', label: 'Fall 2026', start: '2026-09-01', end: '2026-12-31' } } as never;
  assert.deepEqual(syllabusDates('Week 1 Jan 12 Introduction', 'Winter 2026', winter26, true).dates, ['2026-01-12']);
  assert.deepEqual(syllabusDates('12 Mar 31 Capstone Project', 'Winter 2026', winter26, true).dates, ['2026-03-31']);
  assert.deepEqual(syllabusDates('8 Oct 28 Language & Mind', 'Fall 2026', fall26, true).dates, ['2026-10-28']);
  assert.deepEqual(syllabusDates('Jan 27-Jan 31: Stewart Chapters 9 & 10', 'Winter 2026', winter26, true).dates, ['2026-01-27', '2026-01-31']);
  assert.deepEqual(syllabusDates('Zine/Essay Dec 23 35', 'Fall 2026', fall26, true).dates, ['2026-12-23']);
  // Genuine 4-digit historical/citation years remain preserved
  assert.deepEqual(syllabusDates('Approved by Senate on 29 January 2003', 'Fall 2026', fall26, true).dates, ['2003-01-29']);
  assert.deepEqual(syllabusDates('Psychology Review. 2021 Dec 1;90:102087.', 'Fall 2026', fall26, true).dates, ['2021-12-01']);
});
