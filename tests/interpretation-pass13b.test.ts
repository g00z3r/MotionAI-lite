import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSeed } from '../server/core/seed';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { importSyllabus } from '../server/features/academic/syllabus';
import { evaluateCourseGrade } from '../shared/gradingEngine';
import { reviewIssues } from '../shared/syllabusReview';
import { exportCandidateFixturesJson, recordImporterCorrection } from '../shared/correctionRecorder';
import { interpretationCorpus } from '../evaluation/interpretation-corpus';

function makeState(start = '2026-09-01', end = '2026-12-20') {
  const s = createSeed();
  s.semester = { id: 'sem-13b', label: 'Fall 2026', start, end };
  s.profile.semesterStart = start;
  s.profile.semesterEnd = end;
  s.today = start;
  return s;
}

test('Pass 13B: Option A / Option B grading policy extraction and auto-highest grade calculation', async () => {
  const fixture = interpretationCorpus.find(x => x.id === 'dev-option-ab-grading')!;
  const state = makeState(fixture.semester.start, fixture.semester.end);
  const imported = await importSyllabus(
    { filename: fixture.filename, pdfBase64: Buffer.from(fixture.inlineText!, 'utf8').toString('base64') },
    state,
  );
  const draft = imported.draft!;
  const policy = draft.details?.gradingPolicy;
  assert.ok(policy, 'Expected gradingPolicy to be extracted');
  assert.equal(policy.mode, 'schemes');
  assert.equal(policy.executable, true);
  assert.equal(policy.selection, 'highest');
  assert.equal(policy.schemes?.length, 2);

  for (const scenario of fixture.gradingScenarios!) {
    const items = Object.entries(scenario.grades).map(([title, gradePercent]) => ({
      title,
      weightPercent: 0,
      gradePercent,
    }));
    const result = evaluateCourseGrade({ details: draft.details }, items);
    assert.equal(result.executable, true);
    assert.equal(result.currentGrade, scenario.expectedGrade, `Scenario failed: ${scenario.label}`);
    if (scenario.expectedSchemePattern) {
      assert.match(result.activeSchemeLabel ?? '', new RegExp(scenario.expectedSchemePattern, 'i'));
    }
  }
});

test('Pass 13B: Drop-lowest grading policy and non-executable fallback', async () => {
  const fixture = interpretationCorpus.find(x => x.id === 'reg-drop-lowest')!;
  const state = makeState(fixture.semester.start, fixture.semester.end);
  const imported = await importSyllabus(
    { filename: fixture.filename, pdfBase64: Buffer.from(fixture.inlineText!, 'utf8').toString('base64') },
    state,
  );
  const policy = imported.draft!.details?.gradingPolicy;
  assert.ok(policy?.executable);
  const scenario = fixture.gradingScenarios![0];
  const items = Object.entries(scenario.grades).map(([title, gradePercent]) => ({
    title,
    weightPercent: 0,
    gradePercent,
  }));
  const res = evaluateCourseGrade({ details: imported.draft!.details }, items);
  assert.equal(res.currentGrade, scenario.expectedGrade);

  // Non-executable policy must not fabricate a grade
  const nonExec = evaluateCourseGrade(
    {
      details: {
        gradingMode: 'informational',
        gradingPolicy: {
          mode: 'informational',
          executable: false,
          limitationNote: 'Custom instructor discretion policy.',
        },
      },
    },
    items,
  );
  assert.equal(nonExec.executable, false);
  assert.equal(nonExec.currentGrade, 0);
  assert.match(nonExec.limitationNote ?? '', /discretion|informational/i);
});

test('Pass 13B: Cumulative project with two due dates splits into parent group + 2 dated milestones without invented weights', async () => {
  const fixture = interpretationCorpus.find(x => x.id === 'dev-cumulative-project')!;
  const state = makeState(fixture.semester.start, fixture.semester.end);
  const imported = await importSyllabus(
    { filename: fixture.filename, pdfBase64: Buffer.from(fixture.inlineText!, 'utf8').toString('base64') },
    state,
  );
  const draft = imported.draft!;
  const parent = draft.assessments.find(a => a.aggregate && /Cumulative Project/i.test(a.title));
  assert.ok(parent, 'Expected Cumulative Project parent group');
  assert.equal(parent.weightPercent, 50);
  assert.equal(parent.dueDate, null);

  const children = draft.assessments.filter(a => !a.aggregate && a.parentTitle === parent.title);
  assert.equal(children.length, 2);
  assert.deepEqual(
    children.map(c => c.dueDate).sort(),
    ['2026-11-09', '2026-12-03'],
  );
  for (const child of children) {
    assert.equal(child.weightPercent, null, 'Must not fabricate individual milestone weights');
  }
});

test('Pass 13B: Resolves all four Pass 13A parser weaknesses (HIST 2H03, math-2fm3, ISO dates, 24h class times)', async () => {
  const hist = interpretationCorpus.find(x => x.id === 'reg-pass13a-hist-code')!;
  const state = makeState(hist.semester.start, hist.semester.end);
  const histRes = await importSyllabus(
    { filename: hist.filename, pdfBase64: Buffer.from(hist.inlineText!, 'utf8').toString('base64') },
    state,
  );
  assert.equal(histRes.draft?.courseCode, 'HIST 2H03');
  const proj = histRes.draft?.assessments.find(a => /Project 1/i.test(a.title));
  assert.equal(proj?.dueDate, '2026-10-15');
  assert.equal(proj?.start, undefined, 'ISO date 2026-10-15 must not invent a 10:00-15:00 start time');
  assert.equal(proj?.end, undefined);
  assert.ok(
    histRes.draft?.activities?.some(a => a.kind === 'lecture' && a.schedule?.startTime === '11:30' && a.schedule?.endTime === '12:20'),
    'Meridiem-less class time 11:30-12:20 should extract',
  );

  const math = interpretationCorpus.find(x => x.id === 'reg-pass13a-hyphen-code')!;
  const mathRes = await importSyllabus(
    { filename: math.filename, pdfBase64: Buffer.from(math.inlineText!, 'utf8').toString('base64') },
    state,
  );
  assert.equal(mathRes.draft?.courseCode, 'MATH 2FM3');
});

test('Pass 13B: Specific duplicate review messages replace generic wording & correction recorder exports candidate JSON', () => {
  const issues = reviewIssues(
    {
      courseCode: 'TEST 101',
      courseName: 'Test Course',
      assessments: [],
      activities: [
        { kind: 'lecture', title: 'Lecture', section: 'C01', optional: false, confirmed: true },
        { kind: 'lecture', title: 'Lecture', section: 'C01', optional: false, confirmed: true },
      ],
      warnings: [],
    },
    { semester: { id: 's1', label: 'Fall', start: '2026-09-01', end: '2026-12-20' } },
  );
  assert.ok(issues.some(i => i.message.includes('Lecture') && i.message.includes('C01')));
  assert.ok(!issues.some(i => i.message.includes('Review duplicate activity names and sections')));

  const rec = recordImporterCorrection(
    {
      category: 'date',
      entity: 'Midterm 1',
      sourceExcerpt: 'Midterm 1: Oct 15',
      originalInterpretation: { dueDate: null },
      confirmedCorrection: { dueDate: '2026-10-15' },
    },
    { force: true },
  );
  assert.ok(rec);
  const exported = JSON.parse(exportCandidateFixturesJson([rec!]));
  assert.equal(exported.importerVersion, '13B');
  assert.equal(exported.candidates.length, 1);
  assert.equal(exported.candidates[0].entity, 'Midterm 1');
});

test('Pass 13B: End-to-end recordGrade uses executable Option A / Option B policy in Store', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-13b-'));
  try {
    const store = await openStore(join(dir, 'db.json'));
    const services = createServices(store);
    const fixture = interpretationCorpus.find(x => x.id === 'dev-option-ab-grading')!;
    const ctx = await services.getStudentContext({});
    const imported = await importSyllabus(
      { filename: fixture.filename, pdfBase64: Buffer.from(fixture.inlineText!, 'utf8').toString('base64') },
      ctx,
    );
    const course = await services.saveCourse({
      code: 'MATH 2X03',
      name: 'Advanced Calculus',
      color: '#6366f1',
      difficulty: 3,
      confidence: 3,
      targetGrade: 85,
      details: imported.draft!.details,
    });
    const m1 = await services.saveAssessment({ courseId: course.id, title: 'Midterm 1', dueDate: '2026-10-05', weightPercent: 15 });
    const m2 = await services.saveAssessment({ courseId: course.id, title: 'Midterm 2', dueDate: '2026-11-02', weightPercent: 15 });
    const m3 = await services.saveAssessment({ courseId: course.id, title: 'Midterm 3', dueDate: '2026-11-23', weightPercent: 15 });
    const fin = await services.saveAssessment({ courseId: course.id, title: 'Final Exam', dueDate: '2026-12-14', weightPercent: 45 });

    await services.recordGrade({ assessmentId: m1.id, gradePercent: 90 });
    await services.recordGrade({ assessmentId: m2.id, gradePercent: 40 });
    await services.recordGrade({ assessmentId: m3.id, gradePercent: 80 });
    await services.recordGrade({ assessmentId: fin.id, gradePercent: 95 });

    const after = await services.getStudentContext({});
    const updated = after.courses.find(c => c.id === course.id)!;
    // Option B drops weak Midterm 2 (40): (0.30 * 85 + 0.60 * 95) / 0.90 = 82.5 / 0.90 = 91.67 -> 92
    assert.equal(updated.currentGrade, 92);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
