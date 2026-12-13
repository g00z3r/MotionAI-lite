import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { positionedPdf } from './pdf-fixture';
import { createLegacyDemo } from './legacy-demo';

async function calendarFixture(filename: string) {
  const store = await openStore(filename);
  await store.mutate(s => {
    const {revision,...legacy}=createLegacyDemo();
    Object.assign(s,legacy,{academicActivities:[]});
  });
  return store;
}

async function fixture(run: (filename: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'motion-command-'));
  try { await run(join(directory, 'workspace.json')); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test('time off protects commitments and history, preserves work-ahead intent on refresh, and persists atomically', () =>
  fixture(async filename => {
    const store = await calendarFixture(filename);
    const api = createServices(store);
    const original = store.read();
    const block = {
      kind: 'add' as const, timeOff: true, title: 'Family time',
      start: '2026-10-20T13:15:00-04:00', end: '2026-10-21T00:00:00-04:00',
      workAhead: { sessionId: 'future-calculus', start: '2026-10-19T18:00:00-04:00' }
    };
    await assert.rejects(api.previewCommitmentChange({ ...block, start: '2026-10-20T12:15:00-04:00' }), /Research seminar/);
    assert.deepEqual(store.read(), original);
    const proposal = await api.previewCommitmentChange(block);
    assert.deepEqual(store.read().commitments, original.commitments);
    assert.deepEqual(store.read().sessions, original.sessions);
    assert.equal(proposal.changes.find(c => c.sessionId === 'future-calculus')?.after?.date, '2026-10-19');
    await api.updateStudentProfile({ patch: { name: 'Alex Example' } });
    await assert.rejects(api.applyScheduleChanges({ proposalId: proposal.id, approved: true }), /State changed/);
    const refreshed = await api.refreshScheduleProposal({ proposalId: proposal.id });
    assert.deepEqual(refreshed.intent, proposal.intent);
    await assert.rejects(api.applyScheduleChanges({ proposalId: refreshed.id, approved: false }), /Approve/);
    await api.applyScheduleChanges({ proposalId: refreshed.id, approved: true });
    const booked = store.read();
    assert.deepEqual(booked.logs, original.logs);
    assert.deepEqual(booked.assessments, original.assessments);
    assert.equal(booked.sessions.find(s => s.id === 'future-calculus')?.date, '2026-10-19');
    const commitment = booked.commitments.find(c => c.title === block.title)!;
    assert.ok(commitment);
    assert.ok((await api.getSchedule({ start: '2026-10-20', end: '2026-10-20' })).commitments.some(c => c.id === commitment.id));
    assert.ok(!(await api.getSchedule({ start: '2026-10-21', end: '2026-10-21' })).commitments.some(c => c.id === commitment.id));
    const removal = await api.previewCommitmentChange({ kind: 'remove', id: commitment.id });
    await api.discardScheduleProposal({ proposalId: removal.id });
    await assert.rejects(api.applyScheduleChanges({ proposalId: removal.id, approved: true }), /discarded/);
    assert.ok((await openStore(filename)).read().commitments.some(c => c.id === commitment.id));
    const undo = await api.previewCommitmentChange({ kind: 'remove', id: commitment.id });
    await api.applyScheduleChanges({ proposalId: undo.id, approved: true });
    assert.deepEqual(store.read().commitments, original.commitments);
  }));

test('what-if moves preserve database bytes and missed review uses the shared sustainable plan', () =>
  fixture(async filename => {
    const store = await calendarFixture(filename);
    const api = createServices(store);
    const before = await readFile(filename, 'utf8');
    const simulation = await api.simulateScheduleChanges({
      reason: 'Study earlier',
      intent: { moves: [{ sessionId: 'future-calculus', start: '2026-10-19T18:00:00-04:00', end: '2026-10-19T19:00:00-04:00' }] }
    });
    assert.equal(simulation.changes.find(c => c.sessionId === 'future-calculus')?.after?.date, '2026-10-19');
    assert.equal(await readFile(filename, 'utf8'), before);
    await api.logStudySession({ sessionId: 'today-calculus', status: 'missed', actualMinutes: 0 });
    const latest = store.read().proposals.at(-1)!;
    assert.equal(latest.status, 'pending');
    assert.ok(latest.changes.every(c => c.after?.title !== 'Catch-up study'));
    assert.equal(store.read().logs.at(-1)?.sessionId,'today-calculus');
  }));

test('PDF review corrects missing fields and saved text search quotes the original source', () =>
  fixture(async filename => {
    const store = await openStore(filename);
    const api = createServices(store);
    const input = { filename: 'outline.pdf', pdfBase64: positionedPdf([
      { text: 'BIO 123 Ecology' }, { text: 'Fall 2026' },
      { text: 'Midterm TBA worth 30%' }, { text: 'Bring a calculator and photo ID' }
    ]) };
    const before = await readFile(filename, 'utf8');
    const preview = await api.importSyllabus(input);
    assert.equal(await readFile(filename, 'utf8'), before);
    const draft = preview.draft!;
    assert.equal(draft.assessments[0].dueDate, null);
    draft.assessments[0].dueDate = '2026-11-10';
    draft.courseName = 'Ecology';
    const saved = await api.confirmSyllabus({ ...input, draft, importKey: preview.importKey!,
      sourceRevision: preview.sourceRevision!, semesterId: preview.semesterId! });
    assert.ok(store.read().assessments.some(a => a.courseId === saved.courseId && a.dueDate === '2026-11-10'));
    const bytes = await readFile(filename, 'utf8');
    const excerpts = await api.inspectDocument({ id: saved.documentId, search: 'PHOTO id' });
    assert.equal(excerpts.total, 1);
    assert.match(excerpts.passages[0].text, /Bring a calculator and photo ID/);
    assert.equal(excerpts.passages[0].page, 1);
    assert.equal((await api.inspectDocument({ id: saved.documentId, search: 'additional requirement' })).total, 0);
    assert.equal(await readFile(filename, 'utf8'), bytes);
  }));
