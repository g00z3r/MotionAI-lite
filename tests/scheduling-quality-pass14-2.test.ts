import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSeed } from '../server/core/seed';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { instant } from '../shared/calendarTime';
import { autoSchedulingEnabled, defaultStudyPlanning, defaultStudyWorkload, sameStudyPreferences, todaySuggestionsEnabled } from '../shared/studyWorkload';

test('Pass 14.2: meaningful session durations consolidate work without artificial inflation or tiny stubs', () => {
  const s = createSeed();
  s.sessions = [];
  s.logs = [];
  s.commitments = [];
  s.academicActivities = [];
  s.profile.preferredSessionMinutes = 80;
  s.profile.studyPlanning = { ...defaultStudyPlanning, mode: 'timed', optionalReview: false };
  s.profile.studyWorkload = { weeklyMinutes: 720, dailyMinutes: 180, latestFinish: '21:00', restDays: [6, 7], protectedEvenings: [], minimumBreak: 10 };
  s.availability = [1, 2, 3, 4, 5].map(w => ({ id: 'w' + w, weekday: w, startTime: '10:00', endTime: '20:00' }));
  s.assessments = [
    // 80m assignment should become ONE 80m block (not 65m + 15m)
    { id: 'assign-80', courseId: s.courses[0].id, title: 'Lab Assignment 1', dueDate: '2026-10-23', weightPercent: 10, gradePercent: null, estimatedStudyMinutes: 80 },
    // 100m problem set with 60-80m cap should split evenly (e.g. 50+50), never 85+15
    { id: 'ps-100', courseId: s.courses[1].id, title: 'Problem Set 2', dueDate: '2026-10-23', weightPercent: 10, gradePercent: null, estimatedStudyMinutes: 100 },
    // 20m quiz is genuinely short and must NOT be artificially inflated
    { id: 'quiz-20', courseId: s.courses[2].id, title: 'Reading Quiz', dueDate: '2026-10-22', weightPercent: 5, gradePercent: null, estimatedStudyMinutes: 20 }
  ];

  const plan = allocate(s, '2026-10-19', '2026-10-25');
  validateSchedule(s, plan.sessions, new Set(plan.sessions.map(x => x.date)));
  assert.equal(plan.unscheduledMinutes, 0);

  const assignSessions = plan.sessions.filter(x => x.assessmentId === 'assign-80');
  const psSessions = plan.sessions.filter(x => x.assessmentId === 'ps-100');
  const quizSessions = plan.sessions.filter(x => x.assessmentId === 'quiz-20');

  // Exact total effort preserved — zero artificial inflation
  assert.equal(assignSessions.reduce((n, x) => n + x.durationMinutes, 0), 80);
  assert.equal(psSessions.reduce((n, x) => n + x.durationMinutes, 0), 100);
  assert.equal(quizSessions.reduce((n, x) => n + x.durationMinutes, 0), 20);

  // Substantial work has zero tiny (< 30m) fragments
  assert.ok(assignSessions.every(x => x.durationMinutes >= 30), `Expected >=30m sessions for 80m assignment, got ${assignSessions.map(x => x.durationMinutes)}`);
  assert.ok(psSessions.every(x => x.durationMinutes >= 30), `Expected >=30m sessions for 100m problem set, got ${psSessions.map(x => x.durationMinutes)}`);
  // Genuinely short 20m quiz stays one 20m session
  assert.equal(quizSessions.length, 1);
  assert.equal(quizSessions[0].durationMinutes, 20);
});

test('Pass 14.2: distributes workload across lighter days, avoids derived-gap splits, and preserves free weekends', () => {
  const s = createSeed();
  s.sessions = [];
  s.logs = [];
  s.commitments = [];
  s.profile.preferredSessionMinutes = 75;
  s.profile.studyPlanning = { ...defaultStudyPlanning, mode: 'timed', optionalReview: false };
  s.profile.studyWorkload = { weeklyMinutes: 720, dailyMinutes: 180, latestFinish: '20:00', restDays: [6, 7], protectedEvenings: [], minimumBreak: 10 };
  s.profile.classGapStudy = { enabled: true, weekdays: [1, 2, 3, 4, 5] };
  s.availability = [1, 2, 3, 4, 5].map(w => ({ id: 'w' + w, weekday: w, startTime: '11:00', endTime: '18:00' }));
  // Heavy classes on Monday (4h) with a 70m mid-day gap, light Tuesday-Thursday
  s.academicActivities = [
    { id: 'c1', courseId: s.courses[0].id, kind: 'lecture', title: 'Calc Lec', confirmed: true, optional: false, schedule: { startDate: '2026-09-01', endDate: '2026-12-18', weekdays: [1], startTime: '09:30', endTime: '11:50' } },
    { id: 'c2', courseId: s.courses[1].id, kind: 'lecture', title: 'CS Lec', confirmed: true, optional: false, schedule: { startDate: '2026-09-01', endDate: '2026-12-18', weekdays: [1], startTime: '13:00', endTime: '15:00' } }
  ];
  s.assessments = [
    { id: 't1', courseId: s.courses[0].id, title: 'Midterm 1', dueDate: '2026-10-23', weightPercent: 20, gradePercent: null, estimatedStudyMinutes: 120 },
    { id: 't2', courseId: s.courses[1].id, title: 'Project Milestone', dueDate: '2026-10-23', weightPercent: 15, gradePercent: null, estimatedStudyMinutes: 120 },
    { id: 't3', courseId: s.courses[2].id, title: 'Essay Draft', dueDate: '2026-10-23', weightPercent: 15, gradePercent: null, estimatedStudyMinutes: 120 }
  ];

  const plan = allocate(s, '2026-10-19', '2026-10-25');
  validateSchedule(s, plan.sessions, new Set(plan.sessions.map(x => x.date)));
  assert.equal(plan.unscheduledMinutes, 0);

  const byDate = new Map<string, typeof plan.sessions>();
  for (const session of plan.sessions) {
    if (!byDate.has(session.date)) byDate.set(session.date, []);
    byDate.get(session.date)!.push(session);
  }
  // Spread across at least 4 of the 5 weekdays; zero weekend study; zero fragmented <30m sessions
  assert.ok(byDate.size >= 4, `Expected study distributed across >=4 weekdays, used ${byDate.size}`);
  assert.ok(plan.sessions.every(x => x.date <= '2026-10-23'), 'Weekends must remain free');
  assert.ok(plan.sessions.every(x => x.durationMinutes >= 30), `Expected no fragmented <30m sessions, got ${plan.sessions.map(x => x.durationMinutes)}`);

  // No same-day duplicate assessment splits
  for (const list of byDate.values()) {
    const ids = list.map(x => x.assessmentId).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, 'Expected no same-day same-task splits');
  }

  // Zero repeat-plan churn
  const repeat = allocate({ ...s, sessions: plan.sessions }, '2026-10-19', '2026-10-25');
  assert.deepEqual(repeat.sessions, plan.sessions, 'Repeat allocation should produce zero churn');
});

test('Pass 14.2: simplified planning settings migrate legacy flexible safely and support optional Today recommendations + user ownership', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-2-'));
  const dbPath = join(dir, 'db.json');
  try {
    // Seed a legacy flexible workspace with an existing confirmed study block
    const legacy = createSeed({ ...defaultStudyPlanning, mode: 'flexible' });
    const zone = legacy.profile.timezone;
    const confirmedStart = new Date(instant('2026-10-20', 7 * 60 + 30, zone)).toISOString();
    const confirmedEnd = new Date(instant('2026-10-20', 8 * 60 + 30, zone)).toISOString();
    legacy.sessions.push({
      id: 'confirmed-custom',
      courseId: legacy.courses[0].id,
      date: '2026-10-20',
      mode: 'timed',
      start: confirmedStart,
      end: confirmedEnd,
      durationMinutes: 60,
      status: 'planned',
      title: 'My Calculus block',
      reserved: true,
      blockKind: 'dedicated'
    });
    await writeFile(dbPath, JSON.stringify(legacy));

    const store = await openStore(dbPath);
    const api = createServices(store);
    const loaded = await api.getStudentContext({});

    // Safe migration helpers: legacy flexible maps to Today suggestions enabled while preserving records
    assert.equal(autoSchedulingEnabled(loaded.profile.studyPlanning), true);
    assert.equal(todaySuggestionsEnabled(loaded.profile.studyPlanning), true);
    assert.ok(loaded.sessions.some(x => x.id === 'confirmed-custom' && x.reserved === true));

    // Toggling unscheduledSuggestions is detected as a real preference change
    const updatedProfile = {
      ...loaded.profile,
      studyPlanning: { ...loaded.profile.studyPlanning!, mode: 'timed' as const, unscheduledSuggestions: true }
    };
    assert.equal(sameStudyPreferences(updatedProfile, loaded.availability, loaded.profile, loaded.availability), false);

    // Disable automatic scheduling while keeping Today recommendations enabled
    await api.saveStudyPreferences({
      profile: {
        name: loaded.profile.name,
        preferredSessionMinutes: loaded.profile.preferredSessionMinutes,
        studyPreference: loaded.profile.studyPreference,
        classGapStudy: loaded.profile.classGapStudy,
        studyWorkload: loaded.profile.studyWorkload ?? defaultStudyWorkload,
        studyPlanning: { ...loaded.profile.studyPlanning!, mode: 'on-request', unscheduledSuggestions: true },
        workSchedule: loaded.profile.workSchedule
      },
      availability: loaded.availability
    });
    const afterToggle = store.read();
    assert.equal(autoSchedulingEnabled(afterToggle.profile.studyPlanning), false);
    assert.equal(todaySuggestionsEnabled(afterToggle.profile.studyPlanning), true);
    assert.ok(afterToggle.sessions.some(x => x.id === 'confirmed-custom' && x.reserved === true), 'Confirmed block preserved across mode migration');

    // Adding a new assessment with auto-scheduling disabled does NOT invent calendar sessions
    const sessionsBefore = afterToggle.sessions.length;
    await api.saveAssessment({
      courseId: loaded.courses[1].id,
      title: 'Extra Paper',
      dueDate: '2026-10-29',
      weightPercent: 15,
      estimatedStudyMinutes: 90
    });
    assert.equal(store.read().sessions.length, sessionsBefore, 'Disabled automatic scheduling must not add sessions');

    // Manual general study block + Today unscheduled recommendations still work without double-counting
    const genStart = new Date(instant('2026-10-21', 7 * 60 + 30, zone)).toISOString();
    const genEnd = new Date(instant('2026-10-21', 8 * 60 + 30, zone)).toISOString();
    const { created } = await api.createStudyBlock({ date: '2026-10-21', start: genStart, end: genEnd, blockKind: 'general' });
    const recs = await api.getBlockRecommendations({ date: loaded.today, durationMinutes: 60 });
    assert.ok(recs.length >= 1, 'Today unscheduled recommendations remain available when auto-scheduling is off');
    const outlook = forecastWorkload(store.read());
    assert.ok(outlook.items.some(i => i.title === 'Extra Paper'));

    // Re-enabling automatic scheduling adapts around the student's confirmed & manual general blocks
    const adapted = allocate(
      { ...store.read(), profile: { ...store.read().profile, studyPlanning: { ...defaultStudyPlanning, mode: 'timed', unscheduledSuggestions: true } } },
      loaded.today,
      '2026-11-01'
    );
    assert.ok(adapted.sessions.some(x => x.id === 'confirmed-custom' && x.mode === 'timed' && x.start === confirmedStart), 'Confirmed dedicated block preserved');
    assert.ok(adapted.sessions.some(x => x.id === created[0].id && x.blockKind === 'general'), 'Manual general block preserved');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
