import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { initialCalendarDate, resolveClock } from '../shared/clock';
import { instant } from '../shared/calendarTime';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { allocate } from '../server/features/academic/engine';
import { evaluateCourseGrade } from '../shared/gradingEngine';

test('Pass 14: live clock by default, explicit debug clock, reset-to-live, and historical semester isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-clock-'));
  const prevEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);

    const live = await api.getStudentContext({});
    assert.equal(live.clock?.mode, 'live');
    const expectedLiveDate = resolveClock(live.profile.timezone, { mode: 'live' }).date;
    assert.equal(live.today, expectedLiveDate);

    // Historical semester remains accessible without changing the actual current date
    const historical = await api.createSemester({ label: 'Fall 2024', start: '2024-09-03', end: '2024-12-18' });
    const selectedHist = await api.selectSemester({ id: historical.id });
    assert.equal(selectedHist.clock?.mode, 'live');
    assert.equal(selectedHist.today, expectedLiveDate);
    assert.equal(initialCalendarDate(selectedHist.today, selectedHist.semester), '2024-12-18');

    // Developer/debug clock sets explicit simulated date & time and persists across semesters
    const simIso = new Date(instant('2026-10-20', 14 * 60 + 30, live.profile.timezone)).toISOString();
    const simCtx = await api.setSimulatedClock({ now: simIso });
    assert.equal(simCtx.clock?.mode, 'simulated');
    assert.equal(simCtx.today, '2026-10-20');
    assert.equal(resolveClock(simCtx.profile.timezone, simCtx.clock).minutes, 14 * 60 + 30);

    // Reset to live restores real local date & time
    const backToLive = await api.setSimulatedClock({ now: null });
    assert.equal(backToLive.clock?.mode, 'live');
    assert.equal(backToLive.today, expectedLiveDate);
  } finally {
    if (prevEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE = prevEmpty;
    await rm(dir, { recursive: true, force: true });
  }
});

test('Pass 14: general, dedicated, and recurring study blocks, conversions, recommendations, and no double-counting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-blocks-'));
  const prevEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);
    await api.updateSemester({ label: 'Fall 2026', start: '2026-09-08', end: '2026-12-18' });
    const zone = store.read().profile.timezone;
    await api.setSimulatedClock({ now: new Date(instant('2026-10-19', 9 * 60, zone)).toISOString() });

    const calc = await api.saveCourse({
      code: 'MATH 201',
      name: 'Calculus II',
      color: '#6c5ce7',
      difficulty: 4,
      confidence: 3,
      targetGrade: 85
    });
    const midterm = await api.saveAssessment({
      courseId: calc.id,
      title: 'Midterm 1',
      dueDate: '2026-10-23',
      weightPercent: 30,
      estimatedStudyMinutes: 120
    });

    // Set weekday availability 14:00-17:00
    await api.updateAvailability({
      availability: [1, 2, 3, 4, 5].map(weekday => ({ id: `w-${weekday}`, weekday, startTime: '14:00', endTime: '17:00' }))
    });

    const outlookBefore = forecastWorkload(store.read());
    const midtermBefore = outlookBefore.items.find(i => i.id === midterm.id)!;

    // 1. Create a General study block inside existing availability (Mon Oct 19, 14:00-15:00)
    const start1 = new Date(instant('2026-10-19', 14 * 60, zone)).toISOString();
    const end1 = new Date(instant('2026-10-19', 15 * 60, zone)).toISOString();
    const { created } = await api.createStudyBlock({
      date: '2026-10-19',
      start: start1,
      end: end1,
      blockKind: 'general'
    });
    assert.equal(created.length, 1);
    assert.equal(created[0].blockKind, 'general');
    assert.equal(created[0].title, 'Study time');
    assert.equal(created[0].status, 'planned');

    // General block inside existing availability does NOT double-count capacity or count as completed work
    const outlookWithGeneral = forecastWorkload(store.read());
    const midtermWithGeneral = outlookWithGeneral.items.find(i => i.id === midterm.id)!;
    assert.equal(midtermWithGeneral.minutes, midtermBefore.minutes);
    assert.equal(midtermWithGeneral.windowCapacity, midtermBefore.windowCapacity);
    assert.equal((await api.getAcademicProgress({})).completedMinutes, 0);

    // Ranked recommendations for the general block surface the upcoming Midterm 1
    const recs = await api.getBlockRecommendations({ date: '2026-10-19', durationMinutes: 60 });
    assert.ok(recs.length >= 1);
    assert.equal(recs[0].assessmentId, midterm.id);
    assert.ok(recs[0].suggestedMinutes <= 60);

    // 2. Convert General -> Dedicated (Midterm 1), move to another date (Tue Oct 20) & resize to 90 min
    const startTue = new Date(instant('2026-10-20', 14 * 60, zone)).toISOString();
    const endTue = new Date(instant('2026-10-20', 15 * 60 + 30, zone)).toISOString();
    const dedicated = await api.updateStudyBlock({
      sessionId: created[0].id,
      date: '2026-10-20',
      start: startTue,
      end: endTue,
      blockKind: 'dedicated',
      courseId: calc.id,
      assessmentId: midterm.id
    });
    assert.equal(dedicated.blockKind, 'dedicated');
    assert.equal(dedicated.date, '2026-10-20');
    assert.equal(dedicated.durationMinutes, 90);
    assert.equal(dedicated.title, 'Midterm 1 preparation');

    // Dedicated block credits against reserved time, still NOT completed work
    const outlookDedicated = forecastWorkload(store.read());
    assert.equal(outlookDedicated.items.find(i => i.id === midterm.id)!.reserved, 90);
    assert.equal((await api.getAcademicProgress({})).completedMinutes, 0);

    // 3. Convert Dedicated -> General -> Unscheduled recommendation
    const backGeneral = await api.updateStudyBlock({ sessionId: dedicated.id, blockKind: 'general' });
    assert.equal(backGeneral.blockKind, 'general');
    assert.equal(backGeneral.courseId, '');

    const unscheduled = await api.updateStudyBlock({
      sessionId: backGeneral.id,
      mode: 'flexible',
      courseId: calc.id,
      assessmentId: midterm.id
    });
    assert.equal(unscheduled.mode, 'flexible');

    // 4. Create a recurring general study block and verify multiple occurrences + series delete
    const recStart = new Date(instant('2026-10-21', 10 * 60, zone)).toISOString();
    const recEnd = new Date(instant('2026-10-21', 11 * 60, zone)).toISOString();
    const recurring = await api.createStudyBlock({
      date: '2026-10-21',
      start: recStart,
      end: recEnd,
      blockKind: 'general',
      recurrence: { until: '2026-11-04', intervalWeeks: 1 }
    });
    assert.equal(recurring.count, 3);
    assert.ok(recurring.created[0].seriesId);

    // Reporting work on a general block reduces the worked assessment's remaining effort
    const todayGeneral = await api.createStudyBlock({
      date: '2026-10-19',
      start: new Date(instant('2026-10-19', 15 * 60, zone)).toISOString(),
      end: new Date(instant('2026-10-19', 16 * 60, zone)).toISOString(),
      blockKind: 'general'
    });
    await api.logStudySession({
      sessionId: todayGeneral.created[0].id,
      actualMinutes: 45,
      status: 'completed',
      outcome: 'progress',
      courseId: calc.id,
      assessmentId: midterm.id
    });
    const afterReport = forecastWorkload(store.read()).items.find(i => i.id === midterm.id)!;
    assert.equal(afterReport.minutes, 75);
    assert.equal((await api.getAcademicProgress({})).completedMinutes, 45);

    // Delete recurring series
    const deleted = await api.deleteStudyBlock({ sessionId: recurring.created[0].id, scope: 'series' });
    assert.equal(deleted.removed, 3);

    // Allocator preserves student-reserved general blocks and uses natural titles
    const plan = allocate(store.read(), '2026-10-19', '2026-10-23');
    for (const session of plan.sessions) {
      assert.ok(!/^Active recall\b/i.test(session.title), `Expected natural title, got: ${session.title}`);
    }
  } finally {
    if (prevEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE = prevEmpty;
    await rm(dir, { recursive: true, force: true });
  }
});

test('Pass 14: tabular multi-scheme grading policy (Option A / Option B columns) extracts and executes accurately', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass14-grading-'));
  try {
    const store = await openStore(join(dir, 'db.json'));
    const api = createServices(store);
    const syllabus = [
      'MATH 2LA3: Applications of Linear Algebra',
      'Fall 2026',
      'How you are graded: two options, computed for you',
      'Evaluation\tOption A\tOption B',
      'Assignments (best 5 of 6)\t10%\t10%',
      'Midterms (3)\t45% (15% each)\t30% (best 2 of 3)',
      'Final examination\t45%\t60%',
      'Your final mark is the higher of the two — automatically',
      'Midterm 1\tFriday, October 9\t3:30–4:20',
      'Midterm 2\tFriday, November 6\t3:30–4:20',
      'Midterm 3\tWednesday, November 25\t3:30–4:20',
      'With approved relief, for one midterm',
      'Its 15% transfers to the final: remaining two midterms 15% each, assignments 10%, final',
      '60%. These are the Option B weights — it does not create an extra dropped midterm.'
    ].join('\n');

    const res = await api.importSyllabus({
      filename: 'MATH_2LA3_Fall2026.txt',
      pdfBase64: Buffer.from(syllabus, 'utf8').toString('base64')
    });

    const policy = res.draft?.details?.gradingPolicy;
    assert.ok(policy, 'Expected gradingPolicy to be extracted');
    assert.equal(policy.mode, 'schemes');
    assert.equal(policy.executable, true);
    assert.equal(policy.selection, 'highest');
    assert.equal(policy.schemes?.length, 2);
    assert.equal(policy.schemes?.[0].totalWeightPercent, 100);
    assert.equal(policy.schemes?.[1].totalWeightPercent, 100);
    assert.ok(!res.draft?.assessments.some(a => a.title.startsWith('.')));

    const course = {
      id: 'c1',
      code: 'MATH 2LA3',
      name: 'Applications of Linear Algebra',
      color: '#6c5ce7',
      difficulty: 3,
      confidence: 3,
      currentGrade: 0,
      targetGrade: 85,
      details: res.draft?.details
    };
    const evaluated = evaluateCourseGrade(course, [
      { title: 'Assignment 1', weightPercent: 0, gradePercent: 90 },
      { title: 'Assignment 2', weightPercent: 0, gradePercent: 80 },
      { title: 'Assignment 3', weightPercent: 0, gradePercent: 100 },
      { title: 'Assignment 4', weightPercent: 0, gradePercent: 95 },
      { title: 'Assignment 5', weightPercent: 0, gradePercent: 85 },
      { title: 'Assignment 6', weightPercent: 0, gradePercent: 40 },
      { title: 'Midterm 1', weightPercent: 0, gradePercent: 50 },
      { title: 'Midterm 2', weightPercent: 0, gradePercent: 85 },
      { title: 'Midterm 3', weightPercent: 0, gradePercent: 90 },
      { title: 'Final examination', weightPercent: 0, gradePercent: 95 }
    ]);
    assert.equal(evaluated.executable, true);
    assert.equal(evaluated.activeSchemeLabel, 'Option B');
    assert.equal(evaluated.currentGrade, 92);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
