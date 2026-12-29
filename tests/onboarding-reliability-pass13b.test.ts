import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import {
  extractCrossListedCodes,
  normalizeCourseCodeFormat,
  parseCourseCode,
  resolveCourseIdentity,
} from '../shared/courseIdentity';
import { syllabusImporterVersion } from '../server/features/academic/syllabus';
import {
  prepareUnifiedCommitData,
  reconcileSemesterDraft,
  type UnifiedDraftSnapshot,
} from '../shared/semesterDraft';
import { reviewIssues } from '../shared/syllabusReview';

async function withIsolatedServices(fn: (services: ReturnType<typeof createServices>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass13b-rel-'));
  const prevDb = process.env.DB_PATH;
  const prevUp = process.env.UPLOAD_DIR;
  const prevEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.DB_PATH = join(dir, 'db.json');
  process.env.UPLOAD_DIR = join(dir, 'uploads');
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const store = await openStore();
    const services = createServices(store);
    await services.updateSemester({ label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' });
    await fn(services);
  } finally {
    if (prevDb === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = prevDb;
    if (prevUp === undefined) delete process.env.UPLOAD_DIR; else process.env.UPLOAD_DIR = prevUp;
    if (prevEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE; else process.env.MOTION_EMPTY_WORKSPACE = prevEmpty;
    await rm(dir, { recursive: true, force: true });
  }
}

test('Course identity clearly distinguishes formatting normalization from semantic identity resolution', () => {
  // 1. Formatting normalization only
  assert.equal(normalizeCourseCodeFormat('math-2fm3'), 'MATH2FM3');
  assert.equal(normalizeCourseCodeFormat('MATH 2FM3'), 'MATH2FM3');
  assert.notEqual(normalizeCourseCodeFormat('COMPSCI 3DB3'), normalizeCourseCodeFormat('CS 3DB3'));

  const parsedSection = parseCourseCode('MATH 2FM3 C01');
  assert.equal(parsedSection?.displayCode, 'MATH 2FM3');
  assert.equal(parsedSection?.sectionSuffix, 'C01');

  const exactMatch = resolveCourseIdentity({ code: 'math-2fm3' }, { code: 'MATH 2FM3 C01' });
  assert.equal(exactMatch.matched, true);
  assert.equal(exactMatch.kind, 'exact-format');

  // 2. Semantic subject alias match
  const aliasMatch = resolveCourseIdentity({ code: 'COMPSCI 3DB3' }, { code: 'CS 3DB3' });
  assert.equal(aliasMatch.matched, true);
  assert.equal(aliasMatch.kind, 'subject-alias');

  const mathAlias = resolveCourseIdentity({ code: 'MATHEMATICS 2FM3' }, { code: 'MATH 2FM3' });
  assert.equal(mathAlias.matched, true);
  assert.equal(mathAlias.kind, 'subject-alias');

  // 3. Cross-listed alias match
  const crossCodes = extractCrossListedCodes('POTH 305 / PSYC 305: Experimental Design Statistics');
  assert.deepEqual(crossCodes.map(c => c.displayCode), ['POTH 305', 'PSYC 305']);
  const crossMatch = resolveCourseIdentity(
    { code: 'POTH 305', crossListedCodes: ['PSYC 305'] },
    { code: 'PSYC 305' }
  );
  assert.equal(crossMatch.matched, true);
  assert.equal(crossMatch.kind, 'cross-list');

  // 4. Title fallback ONLY when one side lacks a course code
  const titleMatch = resolveCourseIdentity(
    { code: null, name: 'Studio Design Methods' },
    { code: 'DESIGN 3A03', name: 'Studio Design Methods' }
  );
  assert.equal(titleMatch.matched, true);
  assert.equal(titleMatch.kind, 'title-match');

  // 5. Negative controls: NEVER merge distinct catalog numbers or unrelated subjects
  assert.equal(resolveCourseIdentity({ code: 'CS 3DB3' }, { code: 'CS 2DB3' }).matched, false);
  assert.equal(resolveCourseIdentity({ code: 'CHEM 1A03' }, { code: 'PHYS 1A03' }).matched, false);
  assert.equal(
    resolveCourseIdentity(
      { code: 'MATH 2FM3', name: 'Financial Mathematics' },
      { code: 'MATH 2R03', name: 'Financial Mathematics' }
    ).matched,
    false
  );
});

test('Production onboarding: fresh draft with semantic alias, cross-list, multi-slot classes, and repeated submissions commits with 0 unnecessary actions', async () => {
  await withIsolatedServices(async services => {
    const ctx = await services.getStudentContext({});

    const csSyllabus = [
      'COMPSCI 3DB3: Database Systems',
      'Fall 2026',
      'Instructor: Dr. Linnea Bergstrom (lbergstrom@university.edu)',
      'Lectures: Tuesday and Thursday 13:30-14:20 in ITB 137',
      'Lectures: Friday 11:30-12:20 in ITB 137',
      'Office hours: Tuesday 15:00-16:00 in ITB 210',
      'Office hours: Thursday 15:00-16:00 in ITB 210',
      '',
      'Course Evaluation',
      '- Cumulative Project, 40%, due October 16 and November 20',
      '- Field Reflection: 15%, due October 9',
      '- Field Reflection: 15%, due November 13',
      '- Final Exam: 30%, December 15',
    ].join('\n');

    const csBase64 = Buffer.from(csSyllabus, 'utf8').toString('base64');
    const preview = await services.importSyllabus({
      filename: 'COMPSCI_3DB3_Fall2026.txt',
      pdfBase64: csBase64,
    });

    assert.equal(preview.importerVersion, syllabusImporterVersion());
    assert.equal(reviewIssues(preview.draft!, ctx).filter(i => i.blocking).length, 0);

    // Timetable uses abbreviated code "CS 3DB3" while syllabus uses "COMPSCI 3DB3"
    const draftSnapshot: UnifiedDraftSnapshot = {
      semesterId: ctx.semester.id,
      stage: 'review',
      semesterConfirmed: true,
      useSemesterYear: false,
      timetableSources: [],
      timetableMeetings: [
        {
          id: 'tt-cs-tue',
          code: 'CS 3DB3',
          kind: 'lecture',
          day: 2,
          start: '13:30',
          end: '14:20',
          recurrence: { start: '2026-09-01', end: '2026-12-20', interval: 1 },
          include: true,
          issues: [],
        },
        {
          id: 'tt-cs-thu',
          code: 'CS 3DB3',
          kind: 'lecture',
          day: 4,
          start: '13:30',
          end: '14:20',
          recurrence: { start: '2026-09-01', end: '2026-12-20', interval: 1 },
          include: true,
          issues: [],
        },
        {
          id: 'tt-cs-fri',
          code: 'CS 3DB3',
          kind: 'lecture',
          day: 5,
          start: '11:30',
          end: '12:20',
          recurrence: { start: '2026-09-01', end: '2026-12-20', interval: 1 },
          include: true,
          issues: [],
        },
      ],
      timetableSourceByMeetingId: {},
      useSemesterDatesForTimetable: true,
      syllabusSources: [
        {
          id: 'syn-cs',
          filename: 'COMPSCI_3DB3_Fall2026.txt',
          status: 'ready',
          preview,
          draft: preview.draft!,
        },
      ],
      conflictResolutions: {},
    };

    const reconciled = reconcileSemesterDraft(draftSnapshot, ctx.semester, ctx.courses, []);
    assert.equal(reconciled.courses.length, 1, 'COMPSCI 3DB3 and CS 3DB3 must reconcile into 1 unified course');
    assert.equal(reconciled.courses[0].identityResolution, 'subject-alias');
    assert.equal(reconciled.requiredItems.length, 0, 'Fresh draft should require 0 unnecessary student actions');
    assert.equal(reconciled.canCommit, true);

    const prepared = prepareUnifiedCommitData(draftSnapshot, reconciled, ctx.courses);
    const result = await services.commitSemesterOnboarding({
      semesterId: ctx.semester.id,
      sourceRevision: ctx.revision,
      syllabi: prepared.syllabi.map(s => ({
        importKey: s.importKey,
        filename: s.filename,
        pdfBase64: csBase64,
        courseId: s.courseId,
        draft: s.draft,
      })),
      timetable: { useSemesterDates: true, meetings: prepared.timetableMeetings },
    });

    assert.equal(result.syllabiSaved, 1);
    assert.equal(result.courseIds.length, 1);

    const after = await services.getStudentContext({});
    assert.equal(after.courses.length, 1);
    assert.equal(after.courses[0].name, 'Database Systems');
    assert.equal(after.sessions.length, 0, 'Onboarding must never auto-generate study sessions');
  });
});

test('Production onboarding: reimporting the same document into an existing semester is idempotent and creates no duplicates', async () => {
  await withIsolatedServices(async services => {
    const ctx = await services.getStudentContext({});
    const text = [
      'HIST 2H03: Modern European History',
      'Fall 2026',
      'Lectures: Tuesday 11:30-12:20 in MDCL 1305',
      '',
      'Course Evaluation',
      '- Project 1: 2026-10-15 (50%)',
      '- Final Paper: 2026-12-08 (50%)',
    ].join('\n');
    const base64 = Buffer.from(text, 'utf8').toString('base64');

    // First import & commit
    const first = await services.importSyllabus({ filename: 'HIST_2H03.txt', pdfBase64: base64 });
    await services.commitSemesterOnboarding({
      semesterId: ctx.semester.id,
      sourceRevision: ctx.revision,
      syllabi: [{ importKey: first.importKey!, filename: 'HIST_2H03.txt', pdfBase64: base64, draft: first.draft! }],
    });

    const mid = await services.getStudentContext({});
    assert.equal(mid.courses.length, 1);
    assert.equal(mid.assessments.length, 2);

    // Reimport the exact same file via commitSemesterOnboarding
    const second = await services.importSyllabus({ filename: 'HIST_2H03.txt', pdfBase64: base64 });
    const reimportResult = await services.commitSemesterOnboarding({
      semesterId: mid.semester.id,
      sourceRevision: mid.revision,
      syllabi: [{ importKey: second.importKey!, filename: 'HIST_2H03.txt', pdfBase64: base64, draft: second.draft! }],
    });

    assert.equal(reimportResult.syllabiSaved, 0);
    assert.equal(reimportResult.syllabiReused, 1);

    const after = await services.getStudentContext({});
    assert.equal(after.courses.length, 1);
    assert.equal(after.assessments.length, 2);
  });
});

test('Duplicate assessment suppression in reconcileSemesterDraft does not emit redundant syllabus-blocker alongside syllabus-question', () => {
  const snapshot: UnifiedDraftSnapshot = {
    semesterId: 'sem-1',
    stage: 'review',
    semesterConfirmed: true,
    useSemesterYear: false,
    timetableSources: [],
    timetableMeetings: [],
    timetableSourceByMeetingId: {},
    useSemesterDatesForTimetable: true,
    syllabusSources: [
      {
        id: 'syn-dup',
        filename: 'dup.txt',
        status: 'ready',
        draft: {
          courseCode: 'TEST 101',
          courseName: 'Testing',
          assessments: [
            { title: 'Essay', dueDate: '2026-10-10', weightPercent: 50 },
            { title: 'Essay', dueDate: '2026-10-10', weightPercent: 50 },
          ],
          warnings: [],
        },
      },
    ],
    conflictResolutions: {},
  };

  const reconciled = reconcileSemesterDraft(
    snapshot,
    { id: 'sem-1', label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
    [],
    []
  );
  const dupQuestions = reconciled.requiredItems.filter(i => i.kind === 'syllabus-question' && i.task.field === 'duplicate');
  const dupBlockers = reconciled.requiredItems.filter(i => i.kind === 'syllabus-blocker' && i.message.toLowerCase().includes('duplicate assessment'));
  assert.equal(dupQuestions.length, 1);
  assert.equal(dupBlockers.length, 0, 'Duplicate assessment must not also emit a redundant raw syllabus-blocker');
});
