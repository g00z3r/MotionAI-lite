import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { calendarIntegrationServices, timetableFromCalendar } from '../server/features/integrations/calendarImport';
import { calendarUrl, publicCalendarAddress } from '../server/features/integrations/calendarFeed';
import { readCalendar } from '../server/features/integrations/calendarIcs';
import { calendarEntries } from '../src/features/academic-ui/calendarLayout';
import { publishedTerms, schoolDatePreview } from '../shared/registrarDates';

const ics = (...events: string[][]) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Motion//Calendar fixtures//EN',
  ...events.flatMap(lines => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR', ''
].join('\r\n');

test('calendar imports filter earlier years and preserve DST, date-only events and exceptions', () => {
  const old = Array.from({ length: 301 }, (_, index) => [
    `UID:old-${index}`, 'DTSTART:20201001T180000Z', 'DTEND:20201001T190000Z', 'SUMMARY:Old classes'
  ]);
  const data = readCalendar(ics(...old,
    ['UID:weekly', 'DTSTART;TZID=America/Toronto:20261025T090000', 'DTEND;TZID=America/Toronto:20261025T100000',
      'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Weekly meeting'],
    ['UID:weekly', 'RECURRENCE-ID;TZID=America/Toronto:20261108T090000', 'SEQUENCE:1', 'STATUS:CANCELLED'],
    ['UID:weekly', 'RECURRENCE-ID;TZID=America/Toronto:20261115T090000', 'SEQUENCE:1',
      'DTSTART;TZID=America/Toronto:20261114T110000', 'DTEND;TZID=America/Toronto:20261114T120000', 'SUMMARY:Meeting moved'],
    ['UID:all-day', 'DTSTART;VALUE=DATE:20261101', 'SUMMARY:Reading day'],
    ['UID:cancelled', 'DTSTART:20261101T180000Z', 'DTEND:20261101T190000Z', 'SUMMARY:Cancelled class', 'STATUS:CANCELLED']
  ), 'sample', { start: '2026-10-25', end: '2026-11-15' }, 'America/Toronto');
  assert.deepEqual(data.warnings, []);
  assert.deepEqual(data.events.map(event => [event.title, event.start, event.end, event.allDay]), [
    ['Weekly meeting', '2026-10-25T13:00:00.000Z', '2026-10-25T14:00:00.000Z', false],
    ['Reading day', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z', true],
    ['Weekly meeting', '2026-11-01T14:00:00.000Z', '2026-11-01T15:00:00.000Z', false],
    ['Meeting moved', '2026-11-14T16:00:00.000Z', '2026-11-14T17:00:00.000Z', false]
  ]);
});

test('calendar feed accepts public HTTPS names and blocks local and non-routable targets', () => {
  assert.equal(calendarUrl('webcal://calendar.example.edu/feed.ics#hide').href, 'https://calendar.example.edu/feed.ics');
  for (const url of ['http://calendar.example.edu/feed.ics', 'https://127.0.0.1/feed', 'https://[::1]/feed',
    'https://user:password@calendar.example.edu/', 'https://localhost/feed', 'https://example.edu:3443/']) {
    assert.throws(() => calendarUrl(url), /HTTPS calendar link/);
  }
  for (const address of ['::1', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1', '2001:db8::1', '100.64.1.1',
    '169.254.169.254', '10.0.0.1', '172.20.1.5', '192.168.0.1', '0.0.0.0']) assert.equal(publicCalendarAddress(address), false, address);
  assert.equal(publicCalendarAddress('1.1.1.1'), true);
  assert.equal(publicCalendarAddress('2606:4700:4700::1111'), true);
});

test('a broken event in a dense calendar does not hide the readable entries', () => {
  const events = Array.from({ length: 35 }, (_, index) => [
    `UID:calendar-course-${index}`, 'DTSTART;VALUE=DATE:20261102', `SUMMARY:Course item ${index}`
  ]);
  const result = readCalendar(ics(...events,
    ['UID:bad', 'DTSTART;VALUE=DATE:20261102', 'malformed line without a delimiter'],
    ['UID:calendar-course-0', 'DTSTART;VALUE=DATE:20261102', 'SEQUENCE:2', 'SUMMARY:Updated course item']
  ), 'dense', { start: '2026-10-25', end: '2026-11-15' }, 'America/Toronto');
  assert.equal(result.events.length, events.length);
  assert.ok(result.events.every(row => row.allDay));
  assert.ok(result.events.some(row => row.title === 'Updated course item'));
  assert.ok(result.warnings.some(message => /skipped/.test(message)));
});

test('school dates require opt-in and appear as sourced display entries', async context => {
  context.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const directory = await mkdtemp(join(tmpdir(), 'motion-school-dates-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const api = createServices(store);
    const { label, start, end, importantDates } = publishedTerms.mcmaster[0];
    const skipped = await api.createSemester({ label, start, end });
    await api.selectSemester({ id: skipped.id });
    assert.equal(store.read().schoolDates, undefined);
    const schoolDates = { school: 'mcmaster' as const, term: label, preview: schoolDatePreview(importantDates!) };
    await assert.rejects(api.createSemester({ label, start, end, schoolDates: { ...schoolDates, preview: 'stale' } }), /dates changed/);
    const accepted = await api.createSemester({ label, start, end, schoolDates });
    await api.selectSemester({ id: accepted.id });
    const state = store.read();
    assert.deepEqual(state.schoolDates, importantDates);
    assert.deepEqual(state.commitments, []);
    assert.deepEqual(state.academicExceptions, []);
    assert.ok(calendarEntries(state, '2026-10-14', new Set(['personal'])).some(entry =>
      entry.title === 'Reading week' && entry.allDay && entry.source === importantDates![0].source));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a class feed shows one weekly pattern and keeps the actual skipped dates', () => {
  const calendar = readCalendar(ics(
    ['UID:lecture', 'DTSTART;TZID=America/Toronto:20261019T090000', 'DTEND;TZID=America/Toronto:20261019T100000',
      'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=America/Toronto:20261026T090000', 'SUMMARY:COMPSCI 3DB3 Lecture']
  ), 'campus', { start:'2026-10-19', end:'2026-11-20' }, 'America/Toronto');
  const review = timetableFromCalendar(calendar, 'campus', 'America/Toronto');
  assert.equal(review.meetings.length, 1);
  assert.equal(review.meetings[0].include, true);
  assert.deepEqual(review.meetings[0].recurrence, { start:'2026-10-19', end:'2026-11-09', interval:1, excluded:['2026-10-26'] });
});

test('calendar review is read-only, idempotent, revision checked and keeps student edits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-calendar-integration-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    await store.mutate(state => {
      state.semester.start = '2026-10-19';
      state.semester.end = '2026-11-30';
      state.profile.semesterStart = state.semester.start;
      state.profile.semesterEnd = state.semester.end;
      state.commitments = [];
    });
    const api = calendarIntegrationServices(store);
    const read = (hour: number) => api.previewCalendarImport({
      filename: 'School.ics', base64: Buffer.from(ics(
        ['UID:show', 'DTSTART;VALUE=DATE:20261102', 'SUMMARY:Campus closure'],
        ['UID:busy', `DTSTART:20261103T${hour}0000Z`, `DTEND:20261103T${hour + 1}0000Z`, 'SUMMARY:Study club']
      )).toString('base64')
    });
    const prior = store.read();
    const preview = await read(16);
    assert.deepEqual(store.read(), prior);
    const selection = (draft: typeof preview, index: number, mode: 'display' | 'busy') => ({
      previewId: draft.id, semesterId: draft.semesterId, sourceRevision: draft.sourceRevision, eventIds: [draft.events[index].id], mode
    });
    assert.deepEqual(await api.confirmCalendarImport(selection(preview, 0, 'display')), { saved: 1, skipped: 0 });
    assert.equal(store.read().commitments.length, 0);
    assert.ok(calendarEntries(store.read(), '2026-11-02', new Set(['personal'])).some(event => event.title === 'Campus closure'));
    await assert.rejects(api.confirmCalendarImport(selection(preview, 1, 'busy')), /fresh calendar review/);
    const refreshed = await read(16);
    assert.equal(refreshed.events[0].status, 'saved');
    assert.deepEqual(await api.confirmCalendarImport(selection(refreshed, 1, 'busy')), { saved: 1, skipped: 0 });
    assert.equal(store.read().commitments.length, 1);
    await store.mutate(state => { state.commitments[0].title = 'My correction'; });
    const changed = await read(17);
    assert.equal(changed.events[1].id, refreshed.events[1].id);
    assert.equal(changed.events[1].status, 'changed');
    assert.deepEqual(await api.confirmCalendarImport(selection(changed, 1, 'busy')), { saved: 0, skipped: 1 });
    assert.equal(store.read().commitments[0].title, 'My correction');
    const stale = await read(16);
    await store.mutate(state => { state.semester.label = 'Updated semester'; });
    await assert.rejects(api.confirmCalendarImport(selection(stale, 1, 'display')), /semester changed/i);
    assert.equal(store.read().commitments.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
