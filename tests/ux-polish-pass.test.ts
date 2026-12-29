import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schoolDirectory, searchSchools } from '../shared/schoolDirectory';
import { lmsProviders } from '../shared/integrations';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { calendarEntries } from '../src/features/academic-ui/calendarLayout';

test('school directory covers all Ontario universities, pan-Canada, Great Lakes and US with valid HTTPS links', () => {
  assert.ok(schoolDirectory.length >= 200, `expected >= 200 schools, got ${schoolDirectory.length}`);
  const providers = new Set<string>(lmsProviders);
  for (const school of schoolDirectory) {
    assert.ok(providers.has(school.provider), `invalid provider for ${school.name}`);
    const parsed = new URL(school.signIn);
    assert.equal(parsed.protocol, 'https:', `expected https for ${school.name}`);
    assert.equal(parsed.username, '');
    assert.equal(parsed.password, '');
  }

  const requiredOntario = [
    'McMaster University',
    'University of Toronto',
    'University of Waterloo',
    'York University',
    "Queen's University",
    'Western University',
    'University of Ottawa',
    'Carleton University',
    'University of Guelph',
    'Toronto Metropolitan University',
    'Brock University',
    'Wilfrid Laurier University',
    'University of Windsor',
    'Trent University',
    'Lakehead University',
    'Laurentian University',
    'Nipissing University',
    'Ontario Tech University',
    'OCAD University',
    'Algoma University'
  ];
  const names = new Set(schoolDirectory.map(s => s.name));
  for (const name of requiredOntario) {
    assert.ok(names.has(name), `missing Ontario university: ${name}`);
  }

  assert.equal(searchSchools('UofT')[0]?.name, 'University of Toronto');
  assert.equal(searchSchools('Mac')[0]?.name, 'McMaster University');
  assert.equal(searchSchools('UBC')[0]?.name, 'University of British Columbia');
  assert.equal(searchSchools('UMich')[0]?.name, 'University of Michigan');
  assert.equal(searchSchools('OSU')[0]?.name, 'The Ohio State University');
  assert.equal(searchSchools('MIT')[0]?.name, 'Massachusetts Institute of Technology');
  assert.ok(searchSchools('Ontario').length >= 40);
  assert.ok(searchSchools('Great Lakes').length >= 60);
});

test('calendar allows work shifts, personal events, repeating shifts, and study blocks beyond semester boundaries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-beyond-sem-'));
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);
    // Simulate a date AFTER the semester has ended (e.g., Dec 28 after Fall ended Dec 18).
    await store.mutate(state => {
      state.semester.start = '2026-09-01';
      state.semester.end = '2026-12-18';
      state.profile.semesterStart = '2026-09-01';
      state.profile.semesterEnd = '2026-12-18';
      state.today = '2026-12-28';
      state.commitments = [];
      state.sessions = [];
    });

    const single = await api.previewCommitmentChange({
      kind: 'add',
      title: 'Holiday retail shift',
      category: 'work',
      start: '2026-12-29T09:00:00-05:00',
      end: '2026-12-29T17:00:00-05:00',
      applyIfUnchanged: true
    });
    assert.equal(single.status, 'applied');

    const repeating = await api.previewCommitmentChange({
      kind: 'add',
      title: 'Winter break shift',
      category: 'work',
      start: '2026-12-30T10:00:00-05:00',
      end: '2026-12-30T15:00:00-05:00',
      recurrence: { until: '2027-01-13', intervalWeeks: 1 },
      applyIfUnchanged: true
    });
    assert.equal(repeating.status, 'applied');

    const block = await api.createStudyBlock({
      date: '2026-12-31',
      start: '2026-12-31T13:00:00-05:00',
      end: '2026-12-31T14:30:00-05:00',
      blockKind: 'general',
      title: 'Pre-term reading'
    });
    assert.equal(block.created.length, 1);

    const schedule = await api.getSchedule({ start: '2026-12-28', end: '2027-01-15' });
    assert.equal(schedule.commitments.length, 4); // 1 single + 3 weekly occurrences
    assert.equal(schedule.sessions.length, 1);

    const dayEntries = calendarEntries(store.read(), '2026-12-29', new Set(['work', 'personal', 'study']));
    assert.ok(dayEntries.some(e => e.title === 'Holiday retail shift'));

    // Past dates (< today) remain protected.
    await assert.rejects(
      api.previewCommitmentChange({
        kind: 'add',
        title: 'Yesterday event',
        start: '2026-12-27T10:00:00-05:00',
        end: '2026-12-27T11:00:00-05:00',
        applyIfUnchanged: true
      }),
      /today or a future date/i
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
