import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { positionedPdf } from './pdf-fixture';
import { createLegacyDemo } from './legacy-demo';
import { calendarDay } from '../shared/academicCalendar';
import { defaultStudyPlanning } from '../shared/studyWorkload';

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

test('a study-only day off previews moves without writing and retains classes and student reservations', () =>
  fixture(async filename => {
    const store = await calendarFixture(filename);
    await store.mutate(state => {
      const planned = state.sessions.find(row => row.id === 'future-calculus')!;
      planned.assessmentId = 'midterm-calculus';
      state.sessions.push({
        id: 'personal-reservation', courseId: 'calculus', date: '2026-10-20', title: 'My study reservation',
        mode: 'timed', start: '2026-10-20T14:00:00-04:00', end: '2026-10-20T14:30:00-04:00',
        status: 'planned', durationMinutes: 30, blockKind: 'dedicated', reserved: true
      });
    });
    const api = createServices(store);
    const input = { reason: 'Keep tomorrow free', dayOff: '2026-10-20' };
    const original = store.read();
    const bytes = await readFile(filename, 'utf8');
    const proposal = await api.previewStudyPlan(input);
    assert.equal(await readFile(filename, 'utf8'), bytes);
    assert.ok(proposal.changes.some(change => change.sessionId === 'future-calculus' && change.after?.date && change.after.date !== input.dayOff));
    assert.ok(proposal.changes.every(change => change.sessionId !== 'personal-reservation'));
    await api.updateStudentProfile({ patch: { name: 'Example Student' } });
    await assert.rejects(api.applyScheduleChanges({ proposalId: proposal.id, approved: true }), /State changed/);
    const fresh = await api.previewStudyPlan(input);
    await assert.rejects(api.applyScheduleChanges({ proposalId: fresh.id, approved: false }), /Approve/);
    await api.applyScheduleChanges({ proposalId: fresh.id, approved: true });
    const state = (await openStore(filename)).read();
    assert.deepEqual(state.studyDaysOff, [input.dayOff]);
    assert.deepEqual(state.commitments, original.commitments);
    assert.deepEqual(state.logs, original.logs);
    assert.deepEqual(state.sessions.filter(row => row.date === input.dayOff).map(row => row.id), ['personal-reservation']);
  }));

test('initial study plan preferences take effect only after approval and end after fourteen local dates', () =>
  fixture(async filename => {
    const store = await calendarFixture(filename);
    const api = createServices(store);
    const before = store.read();
    const planning = { ...defaultStudyPlanning, availabilityConfirmed: true as const };
    const proposal = await api.previewStudyPlan({ reason: 'New routine', preferences: { planning, availability: before.availability } });
    assert.deepEqual(store.read(), before);
    assert.equal(proposal.range?.end, calendarDay(before.today, 13));
    await api.applyScheduleChanges({ proposalId: proposal.id, approved: true });
    assert.deepEqual(store.read().profile.studyPlanning, planning);
    assert.equal(store.read().studySuggestionsThrough, proposal.range?.end);
  }));

test('rollover extends the plan once across month and clock changes without moving existing sessions', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-31T15:00:00Z') });
  await fixture(async filename => {
    const store = await calendarFixture(filename);
    await store.setSimulatedClock(null);
    await store.mutate(state => {
      state.profile.studyPlanning = { ...defaultStudyPlanning, availabilityConfirmed: true };
      state.studySuggestionsThrough = '2026-11-12';
      state.assessments.push({ id: 'essay', courseId: 'calculus', title: 'Essay', dueDate: '2026-11-16',
        weightPercent: 30, gradePercent: null, estimatedStudyMinutes: 165 });
    });
    const api = createServices(store);
    const original = store.read();
    assert.deepEqual(await api.extendStudyPlan({}), { extended: true });
    assert.equal(store.read().studySuggestionsThrough, '2026-11-13');
    assert.deepEqual(await api.extendStudyPlan({}), { extended: false });
    context.mock.timers.tick(86_400_000);
    assert.deepEqual(await api.extendStudyPlan({}), { extended: true });
    const state = store.read();
    assert.equal(state.studySuggestionsThrough, '2026-11-14');
    assert.deepEqual(state.sessions.filter(row => original.sessions.some(earlier => earlier.id === row.id)), original.sessions);
    const bytes = await readFile(filename, 'utf8');
    assert.deepEqual(await api.extendStudyPlan({}), { extended: false });
    assert.equal(await readFile(filename, 'utf8'), bytes);
  });
});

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
