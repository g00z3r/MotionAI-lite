import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSeed } from '../server/core/seed';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { previewStudyWeek } from '../server/features/academic/studyPreview';
import { meetingWindows } from '../server/features/academic/syllabusActivities';
import { academicOccurrences, calendarDay, semesterBreakSuggestions } from '../shared/academicCalendar';
import { explicitContactName, sourceOfficeHours } from '../shared/courseSource';
import { defaultStudyPlanning } from '../shared/studyWorkload';

test('the two-week calendar sketch uses the shared allocator without saving or overlapping work', () => {
  const state = createSeed();
  state.profile.studyPlanning = { ...defaultStudyPlanning };
  state.availability = [];
  state.sessions = [];
  state.logs = [];
  state.commitments = [];
  state.academicActivities = [];
  state.assessments = [{ id: 'essay', courseId: state.courses[0].id, title: 'Research essay',
    dueDate: calendarDay(state.today, 9), gradePercent: null, weightPercent: 15, estimatedStudyMinutes: 120 }];
  const snapshot = structuredClone(state);
  const blocks = previewStudyWeek(state);
  assert.ok(blocks.length > 0);
  assert.ok(blocks.every(block => block.mode === 'timed' && !block.reserved &&
    block.date >= state.today && block.date <= calendarDay(state.today, 13)));
  assert.deepEqual(state, snapshot);
  const first = blocks[0];
  assert.equal(first.mode, 'timed');
  if (first.mode !== 'timed') throw new Error('Expected a timed preview');
  state.commitments.push({ id: 'busy', title: 'Work shift', start: first.start, end: first.end, category: 'work' });
  const backup = previewStudyWeek(state);
  assert.ok(backup.length > 0);
  assert.ok(backup.every(block => block.mode === 'timed' &&
    (Date.parse(block.end) <= Date.parse(first.start) || Date.parse(block.start) >= Date.parse(first.end))));
  state.profile.studyPlanning.availabilityConfirmed = true;
  assert.deepEqual(previewStudyWeek(state), []);
});

test('source contact and unmarked office-hour ranges require a clear association', () => {
  assert.equal(explicitContactName('Jules Wu: jw@example.edu', 'jw@example.edu'), 'Jules Wu');
  assert.equal(explicitContactName('Unassigned addresses: jw@example.edu admin@example.edu', 'jw@example.edu'), undefined);
  assert.equal(explicitContactName('Space Services: admin@example.edu', 'admin@example.edu'), undefined);
  assert.deepEqual(sourceOfficeHours('Office Hours: We. 12:30–1:30'),
    { weekdays: [3], startTime: '12:30', endTime: '13:30' });
  assert.deepEqual(meetingWindows('We. 12:30–1:30', true),
    [{ weekdays: [3], clock: { startTime: '12:30', endTime: '13:30' } }]);
  assert.deepEqual(meetingWindows('We. 12:30–1:30'), []);
  assert.equal(sourceOfficeHours('Office hours by appointment'), undefined);
});

test('a shared break requires corroborating named sources and preserves optional help', () => {
  const state = createSeed();
  const [first, second, third] = state.courses;
  const startDate = '2026-10-26', endDate = '2026-11-01';
  const source = (id: string, courseId: string, date: string, text: string) =>
    ({ id, courseId, title: text, startDate: date, endDate: date, kind: 'cancellation' as const,
      evidence: [{ page: 1, text, method: 'row' as const }] });
  state.academicExceptions = [
    source('one', first.id, '2026-10-27', 'October 27: Reading week'),
    source('two', second.id, '2026-10-28', 'October 28: No tutorial')
  ];
  const schedule = { weekdays: [4], startTime: '14:00', endTime: '15:00', startDate, endDate };
  state.academicActivities = [
    { id: 'lecture', courseId: third.id, kind: 'lecture', optional: false, confirmed: true, title: 'Lecture', schedule },
    { id: 'office', courseId: third.id, kind: 'officeHours', optional: true, confirmed: true, title: 'Office hours', schedule }
  ];
  assert.deepEqual(semesterBreakSuggestions(state), []);
  state.academicExceptions.push(source('three', second.id, '2026-10-28', 'October 28: Fall reading week'));
  const [proposal] = semesterBreakSuggestions(state);
  assert.equal(proposal.startDate, startDate);
  assert.deepEqual(proposal.classes.map(item => item.activityId), ['lecture']);
  state.academicExceptions.push({ id: 'approved', title: 'Reading week', kind: 'week', startDate, endDate });
  assert.deepEqual(academicOccurrences(state, startDate, endDate).map(item => item.activityId), ['office']);
});

test('progress can be recorded with no guessed minutes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-outcome-only-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const api = createServices(store);
    const before = store.read();
    const assessment = before.assessments.find(item => item.gradePercent === null)!;
    const result = await api.reportAssessmentWork({ assessmentId: assessment.id, sourceRevision: before.revision, outcome: 'progress' });
    assert.equal(result.timeNotReported, true);
    assert.equal(result.actualMinutes, 0);
    assert.equal(result.outcome, 'progress');
    assert.equal(store.read().assessments.find(item => item.id === assessment.id)?.gradePercent, null);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
