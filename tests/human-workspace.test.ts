import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importDocument, setMeta } from '../training-lab/core/corpus';
import { buildDataset, readExamples } from '../training-lab/core/dataset';
import { interpretDocument } from '../training-lab/core/queue';
import { buildHumanDocument, humanEligibility } from '../training-lab/core/humanJobs';
import { humanAnswerKey, humanSource, openHumanSession, saveHumanDecision, undoHumanDecision } from '../training-lab/core/humanReview';
import { checkHumanContributions, compareHumanCandidate, exportHumanCorrections, humanDateExamples, prepareHumanPilot } from '../training-lab/core/humanPilot';
import { deadlineSchema, humanAnswerSchema } from '../training-lab/core/humanSchema';
import { applyPatch } from '../training-lab/core/review';
import { labPath, writeJson } from '../training-lab/core/storage';

test('human review is reversible, preserves developer labels and rechecks training eligibility', async () => {
  const original = process.env.LAB_DIR;
  process.env.LAB_DIR = await mkdtemp(join(tmpdir(), 'motion-human-review-'));
  try {
    const actor = { type: 'human' as const, id: 'fixture-reviewer' };
    const reviewer = { type: 'agent' as const, id: 'fixture-adjudicator' };
    const { docId } = await importDocument('history.txt', Buffer.from([
      'HIST 2A03 Social History', 'Fall 2026', 'Course evaluation',
      'Essay 1 (30%) due October 19, 2026', 'Midterm Test (30%) on November 2, 2026',
      'Final Exam (40%) scheduled by the Registrar',
    ].join('\n')), { actor, institution: 'Fixture University', enqueue: false });
    assert.ok(docId);
    await interpretDocument(docId);
    const { docId: validationId } = await importDocument('inorganic.txt', Buffer.from([
      'CHEM 4B10 Inorganic Chemistry', 'Winter 2027', 'Evaluation criteria',
      'Catalysis laboratory report (35%) due February 22, 2027',
      'Spectroscopy practical examination (65%) held March 24, 2027',
    ].join('\n')), { actor, institution: 'Separate Fixture Institution', enqueue: false });
    assert.ok(validationId);
    await interpretDocument(validationId);
    await applyPatch(validationId, { ops: [{ op: 'approveDocument' }] }, actor);
    await writeJson(labPath('splits.json'), { schemaVersion: 1, ratios: { train: .6, validation: .2, test: .2 },
      groups: { fixture: { split: 'train', locked: false, docIds: [docId], reasons: [] },
        reference: { split: 'validation', locked: false, docIds: [validationId], reasons: [] } },
      docGroup: { [docId]: 'fixture', [validationId]: 'reference' }, updatedAt: new Date().toISOString() });
    const before = await readFile(labPath('documents', docId, 'annotation.json'), 'utf8');
    const prePilot = await buildDataset();
    const pilot = await prepareHumanPilot(prePilot.manifest.version, 3);
    assert.equal(pilot.metrics.syllabi, 1);
    assert.equal(pilot.jobs, 3);
    const doc = await buildHumanDocument(docId, await humanEligibility());
    const essay = doc?.jobs.find(j => j.kind === 'deadline' && /Essay/i.test(j.question));
    assert.ok(essay);
    assert.ok(essay.evidence.some(e => /October 19/.test(e.text)));
    await openHumanSession(actor, { mode: 'deadline', docId }, essay.id);
    const input = { jobId: essay.id, requestId: randomUUID(), action: 'edit',
      answer: { kind: 'deadline', value: { state: 'exact', date: '2026-10-19', wording: 'October 19, 2026' } } };
    const result = await saveHumanDecision(actor, input);
    assert.notEqual(result.queue.job?.id, essay.id);
    const retry = await saveHumanDecision(actor, input);
    assert.equal(retry.decision.id, result.decision.id);
    assert.equal((await exportHumanCorrections()).available, 1);
    await checkHumanContributions([result.decision.id], reviewer, 'The fixture states the date on the assessment row.');
    assert.equal((await humanDateExamples()).length, 1);
    const dataset = await buildDataset(undefined, { humanDeadlines: true });
    const examples = await readExamples(dataset.manifest.version, 'date-role');
    assert.ok(examples.some(e => e.split === 'train' && e.label === 'deadline' && e.labelSource.records?.includes(result.decision.id)));
    assert.ok(examples.every(e => e.docId !== validationId || e.split === 'validation'));
    const comparison = await compareHumanCandidate({ ids: [result.decision.id], details: 'Identical candidate to exercise the no-improvement gate.' });
    assert.ok('passed' in comparison);
    assert.equal(comparison.passed, false);
    assert.deepEqual(comparison.gains, []);
    assert.equal((await exportHumanCorrections()).available, 0);
    assert.equal((await exportHumanCorrections({ includeConsumed: true })).available, 1);
    await setMeta(docId, { permissionNote: 'Local evaluation only.' });
    assert.equal((await exportHumanCorrections()).available, 0);
    assert.equal((await humanDateExamples()).length, 0);
    const reopened = await undoHumanDecision(actor, result.decision.id);
    assert.equal(reopened.job?.id, essay.id);
    assert.equal(reopened.prior, undefined);
    assert.equal(await readFile(labPath('documents', docId, 'annotation.json'), 'utf8'), before);
    const key = await humanAnswerKey(actor, docId);
    assert.equal(key.status, 'Unreviewed');
    assert.ok(key.pageReviews.length > 0);
    assert.ok((await humanSource(docId)).rows.some(row => /October 19/.test(row.text)));
  } finally {
    if (original === undefined) delete process.env.LAB_DIR;
    else process.env.LAB_DIR = original;
  }
});

test('human answer types keep open dates distinct and reject invalid relationships', () => {
  for (const state of ['tbd', 'unannounced', 'registrar', 'not-specified', 'insufficient', 'ambiguous']) {
    assert.deepEqual(deadlineSchema.parse({ state }), { state });
  }
  assert.equal(deadlineSchema.safeParse({ state: 'unannounced', date: '2026-10-01' }).success, false);
  assert.equal(deadlineSchema.safeParse({ state: 'date-time', date: '2026-10-01', time: '14:30' }).success, true);
  assert.equal(deadlineSchema.safeParse({ state: 'range', date: '2026-10-13', end: '2026-10-01' }).success, false);
  const row = { title: 'Quiz 1', category: 'quiz', weight: 5, deadline: { state: 'not-specified' } };
  assert.equal(humanAnswerSchema.safeParse({ kind: 'assessments', items: [{ ...row, id: 'quiz', parent: 'absent' }] }).success, false);
  assert.equal(humanAnswerSchema.safeParse({ kind: 'assessments', items: [{ ...row, id: 'group', group: { distribution: 'unknown' } },
    { ...row, id: 'quiz', parent: 'group' }] }).success, true);
});
