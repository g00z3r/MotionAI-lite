import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { importDocument } from '../training-lab/core/corpus';
import { buildDataset } from '../training-lab/core/dataset';
import { normalizeExperiment, recordExperiment } from '../training-lab/core/experiments';
import { trainingOverview } from '../training-lab/core/overview';
import { runQueue } from '../training-lab/core/queue';
import { applyPatch } from '../training-lab/core/review';
import { DEFAULT_LAB_DIR, isDefaultLabDir, labDir } from '../training-lab/core/storage';

async function withTempLab<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'motion-lab-vis-'));
  const prev = process.env.LAB_DIR;
  process.env.LAB_DIR = dir;
  try { return await fn(dir); }
  finally {
    if (prev === undefined) delete process.env.LAB_DIR;
    else process.env.LAB_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('canonical default store points to data/training-lab-2026', () => {
  assert.equal(DEFAULT_LAB_DIR, 'data/training-lab-2026');
  const prev = process.env.LAB_DIR;
  try {
    delete process.env.LAB_DIR;
    assert.equal(labDir(), resolve('data/training-lab-2026'));
    assert.equal(isDefaultLabDir(), true);
    process.env.LAB_DIR = join(tmpdir(), 'custom-lab-store');
    assert.equal(isDefaultLabDir(), false);
  } finally {
    if (prev === undefined) delete process.env.LAB_DIR;
    else process.env.LAB_DIR = prev;
  }
});

test('normalizeExperiment handles both full and partial/unsuccessful experiment records', () => {
  const full = normalizeExperiment({
    id: 'exp-001',
    at: '2026-12-20T10:00:00Z',
    iteration: 1,
    title: 'Baseline run',
    hypothesis: 'Test baseline',
    changes: ['c1'],
    datasetVersion: 'ds-abc',
    outcome: 'reverted',
    tasks: { 'date-role': { baselineF1: 0.4, modelF1: 0.35, gatePassed: false, failedChecks: ['beats baseline'] } },
    findings: ['regressed'],
    bottlenecks: ['recall'],
    nextStep: 'adjust features',
  }, 0);
  assert.equal(full.outcome, 'reverted');
  assert.equal(full.iteration, 1);
  assert.equal(full.title, 'Baseline run');

  const partial = normalizeExperiment({
    id: 'exp-undefined-2026-12-21T00-21-19',
    at: '2026-12-21T00:21:19Z',
    cycle: 10,
    datasetVersion: 'ds-0d96ec011f0d',
    notes: 'Cycle 5 ablation',
    tasks: { 'date-role': { baselineF1: 0.25, modelF1: 0.65, gatePassed: false } },
  }, 9);
  assert.equal(partial.iteration, 10);
  assert.equal(partial.title, 'Cycle 5 ablation');
  assert.equal(partial.outcome, 'inconclusive');
  assert.deepEqual(partial.findings, []);
});

test('trainingOverview distinguishes corpus, annotations, dataset examples, experiments and AI recommendations', async () => {
  await withTempLab(async dir => {
    const actor = { type: 'agent' as const, id: 'test-reviewer' };
    const syllabusA = Buffer.from([
      'CS 101 Introduction to Computing',
      'Fall 2026',
      'Assessments',
      'Assignment 1 due September 25, 2026 worth 20%',
      'Final Exam December 15, 2026 worth 50%',
    ].join('\n'));
    const syllabusB = Buffer.from([
      'MATH 201 Linear Algebra',
      'Fall 2026',
      'Grading',
      'Quiz 1 due October 10, 2026 worth 15%',
    ].join('\n'));

    const impA = await importDocument('cs101.txt', syllabusA, { actor, institution: 'Test U' });
    const impB = await importDocument('math201.txt', syllabusB, { actor, institution: 'Test U' });
    assert.equal(impA.status, 'imported');
    assert.equal(impB.status, 'imported');
    await runQueue({ writeReport: false });

    await applyPatch(impA.docId!, { ops: [{ op: 'approveDocument' }] }, actor, 'verify');
    await buildDataset();
    await recordExperiment({
      iteration: 1,
      title: 'Initial ablation',
      hypothesis: 'Check baseline',
      changes: ['initial'],
      datasetVersion: 'ds-test',
      outcome: 'reverted',
      tasks: {},
      findings: ['Not enough labels'],
      bottlenecks: ['Need more reviewed docs'],
      nextStep: 'Review more train docs',
    });

    const ov = await trainingOverview();
    assert.equal(ov.store.path, resolve(dir));
    assert.equal(ov.store.isCanonicalDefault, false);
    assert.equal(ov.store.isolatedFromProduction, true);
    assert.equal(ov.corpus.totalDocuments, 2);
    assert.equal(ov.corpus.uniqueSyllabi, 2);
    assert.equal(ov.corpus.reviewedDocuments, 1);
    assert.equal(ov.corpus.unreviewedDocuments, 1);
    assert.ok(ov.annotations.totalLogEntries >= 1);
    assert.equal(ov.annotations.documentsWithHistory, 1);
    assert.equal(ov.datasets.count, 1);
    assert.equal(ov.datasets.growth.length, 1);
    assert.equal(ov.models.totalArtifacts, 0);
    assert.equal(ov.models.championCount, 0);
    assert.equal(ov.experiments.total, 1);
    assert.equal(ov.experiments.reverted, 1);
    assert.ok(ov.recommendations.length > 0);
  });
});
