import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { defaultStudyPlanning } from '../shared/studyWorkload';
import { calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { createSeed } from '../server/core/seed';
import { gradeFollowUps } from '../src/features/academic-ui/GradeFollowUps';

test('confirming study hours creates only tentative study and opting out preserves reservations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-study-hours-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const api = createServices(store);
    await store.mutate(state => {
      const courseId = state.courses[0].id;
      state.assessments = [{
        id: 'paper', courseId, title: 'Research paper', dueDate: calendarDay(state.today, 10),
        weightPercent: 30, gradePercent: null, estimatedStudyMinutes: 180
      }];
      state.availability = [];
      state.academicActivities = [];
      state.commitments = [];
      state.sessions = [];
      state.logs = [];
      state.proposals = [];
      state.profile.classGapStudy = { enabled: false };
    });
    const before = store.read();
    const availability = [1, 3, 5].map(weekday => ({ id: String(weekday), weekday, startTime: '14:00', endTime: '17:00' }));
    const profile = {
      name: before.profile.name, studyPreference: before.profile.studyPreference,
      preferredSessionMinutes: before.profile.preferredSessionMinutes, classGapStudy: before.profile.classGapStudy,
      studyPlanning: { ...defaultStudyPlanning, availabilityConfirmed: true as const }
    };
    await api.commitSemesterOnboarding({
      semesterId: before.semester.id, sourceRevision: before.revision, syllabi: [],
      preferences: { profile, availability }
    });
    const active = store.read();
    assert.ok(active.sessions.length > 1);
    assert.ok(active.sessions.every(session => session.mode === 'timed' && !session.reserved &&
      availability.some(window => window.weekday === calendarWeekday(session.date))));
    assert.equal(active.proposals.at(-1)?.status, 'applied');
    assert.equal(active.logs.length, 0);

    const [keep, replace] = active.sessions;
    assert.ok(keep.mode === 'timed' && replace.mode === 'timed');
    await api.updateStudyBlock({ sessionId: keep.id, reserved: true });
    const result = await api.previewCommitmentChange({
      kind: 'add', title: 'Appointment', start: replace.start, end: replace.end, applyIfUnchanged: true
    });
    assert.equal(result.status, 'applied', 'An ordinary event can displace tentative suggestions directly');
    const saved = store.read();
    const reservation = saved.sessions.find(session => session.id === keep.id);
    assert.ok(reservation?.reserved);
    await api.saveStudyPreferences({
      profile: { ...profile, studyPlanning: { ...profile.studyPlanning, mode: 'on-request' } }, availability
    });
    assert.deepEqual(store.read().sessions, [reservation]);
    assert.deepEqual(store.read().commitments, saved.commitments);

    const semester = await store.create({ label: 'Next term', start: '2027-01-04', end: '2027-04-30' });
    const next = await store.select(semester.id);
    assert.deepEqual(next.availability, availability);
    assert.equal(next.profile.studyPlanning?.mode, 'on-request');
    assert.equal(next.sessions.length, 0);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test('grade prompts respect firm dates, delay, snooze, recorded grades, and expiry', () => {
  const s = createSeed();
  const item = { ...s.assessments[0], dueDate: '2026-10-21', gradePercent: null };
  s.assessments = [item, { ...item, id: 'tentative', deadlineStatus: 'tentative' }, { ...item, id: 'graded', gradePercent: 95 }];
  assert.deepEqual(gradeFollowUps(s, '2026-10-27', {}), []);
  assert.deepEqual(gradeFollowUps(s, '2026-10-28', {}), [item]);
  const snoozes = { [item.id + ':' + item.dueDate]: '2026-11-04' };
  assert.deepEqual(gradeFollowUps(s, '2026-11-03', snoozes), []);
  assert.deepEqual(gradeFollowUps(s, '2026-11-04', snoozes), [item]);
  assert.deepEqual(gradeFollowUps(s, '2026-12-05', {}), []);
});
