import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import {
  evidenceForConflict,
  findDuplicateSyllabus,
  mergeTimetableMeetings,
  prepareUnifiedCommitData,
  reconcileSemesterDraft,
  type UnifiedDraftSnapshot
} from '../shared/semesterDraft';
import type { TimetableMeeting } from '../shared/timetable';

function isolatedWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), 'motion-pass13a-'));
  const dbPath = join(dir, 'db.json');
  const uploadDir = join(dir, 'uploads');
  return { dir, dbPath, uploadDir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function makeSyllabusTxt(opts: {
  code: string;
  name: string;
  classLine?: string;
  instructor?: string;
  email?: string;
  assessments: Array<{ title: string; date: string; weight: number }>;
  breakLine?: string;
}) {
  const lines = [
    `${opts.code}: ${opts.name}`,
    'Term: Fall 2026',
    opts.instructor ? `Instructor: ${opts.instructor}` : '',
    opts.email ? `Email: ${opts.email}` : '',
    opts.classLine ? `Class Schedule: ${opts.classLine}` : '',
    opts.breakLine || '',
    'Grading Scheme:',
    ...opts.assessments.map(a => `- ${a.title}: ${a.date} (${a.weight}%)`)
  ].filter(Boolean);
  return Buffer.from(lines.join('\n'), 'utf8').toString('base64');
}

function makeTimetableIcs(events: Array<{
  uid: string;
  summary: string;
  dtstart: string;
  dtend: string;
  byday: string;
  until: string;
  location?: string;
}>) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MotionTest//EN',
    ...events.flatMap(ev => [
      'BEGIN:VEVENT',
      `UID:${ev.uid}`,
      `SUMMARY:${ev.summary}`,
      `DTSTART;TZID=America/Toronto:${ev.dtstart}`,
      `DTEND;TZID=America/Toronto:${ev.dtend}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${ev.byday};UNTIL=${ev.until}`,
      ...(ev.location ? [`LOCATION:${ev.location}`] : []),
      'END:VEVENT'
    ]),
    'END:VCALENDAR'
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64');
}

test('Pass 13A: unified 5-course onboarding merges differently formatted codes, reconciles matching classes, commits atomically with zero study sessions, and is idempotent on retry', async () => {
  const ws = isolatedWorkspace();
  const prevEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const store = await openStore(ws.dbPath);
    const svc = createServices(store);
    await svc.updateSemester({ label: 'Fall 2026', start: '2026-09-01', end: '2026-12-18' });
    const ctx0 = await svc.getStudentContext({});

    // 1. Extract timetable ICS with 5 courses using varied formatting (hyphens, compact, underscores, lowercase)
    const icsBase64 = makeTimetableIcs([
      { uid: 'u1', summary: 'MATH-2FM3 Lecture C01', dtstart: '20260908T103000', dtend: '20260908T112000', byday: 'TU', until: '20261208T235900Z', location: 'BSB 147' },
      { uid: 'u2', summary: 'COMPSCI2XC3 Lecture C01', dtstart: '20260907T093000', dtend: '20260907T102000', byday: 'MO', until: '20261207T235900Z', location: 'ITB 137' },
      { uid: 'u3', summary: 'STATS 2D03 Lecture C01', dtstart: '20260909T133000', dtend: '20260909T142000', byday: 'WE', until: '20261209T235900Z', location: 'HH 302' },
      { uid: 'u4', summary: 'ECON-2G03 Lecture C01', dtstart: '20260910T113000', dtend: '20260910T122000', byday: 'TH', until: '20261210T235900Z', location: 'KTH B135' },
      { uid: 'u5', summary: 'PHIL 2B03 Lecture C01', dtstart: '20260911T143000', dtend: '20260911T152000', byday: 'FR', until: '20261211T235900Z', location: 'CNH 104' }
    ]);
    const tt = await svc.extractTimetable({ filename: 'fall2026.ics', base64: icsBase64 });
    assert.equal(tt.meetings.length, 5);

    // 2. Extract 5 syllabi with standard codes (some differing in spacing/punctuation from the timetable)
    const specs = [
      { file: 'math.txt', code: 'MATH 2FM3', name: 'Financial Mathematics', classLine: 'Lectures: Tuesday 10:30 AM - 11:20 AM in BSB 147', instructor: 'Dr. Traian Pirvu', email: 'tpirvu@mcmaster.ca', assessments: [{ title: 'Midterm Exam', date: 'October 20, 2026', weight: 40 }, { title: 'Final Exam', date: 'December 12, 2026', weight: 60 }] },
      { file: 'cs.txt', code: 'COMPSCI 2XC3', name: 'Software Practice', assessments: [{ title: 'Project 1', date: 'October 15, 2026', weight: 50 }, { title: 'Project 2', date: 'November 30, 2026', weight: 50 }] },
      { file: 'stats.txt', code: 'STATS 2D03', name: 'Introduction to Probability', assessments: [{ title: 'Quiz 1', date: 'October 5, 2026', weight: 25 }, { title: 'Final Exam', date: 'December 14, 2026', weight: 75 }] },
      { file: 'econ.txt', code: 'ECON 2G03', name: 'Intermediate Microeconomics', assessments: [{ title: 'Assignment 1', date: 'October 12, 2026', weight: 30 }, { title: 'Final Exam', date: 'December 15, 2026', weight: 70 }] },
      { file: 'phil.txt', code: 'PHIL 2B03', name: 'Introduction to Logic', assessments: [{ title: 'Essay 1', date: 'November 2, 2026', weight: 45 }, { title: 'Final Paper', date: 'December 10, 2026', weight: 55 }] }
    ];

    const syllabusPayloads = await Promise.all(
      specs.map(async (spec, idx) => {
        const pdfBase64 = makeSyllabusTxt(spec);
        const preview = await svc.importSyllabus({ filename: spec.file, pdfBase64 });
        return { id: `syn-${idx}`, filename: spec.file, pdfBase64, preview, draft: structuredClone(preview.draft!) };
      })
    );

    // Verify duplicate syllabus upload detection
    assert.ok(
      findDuplicateSyllabus(
        syllabusPayloads.map(s => ({ id: s.id, filename: s.filename, status: 'ready', preview: s.preview, draft: s.draft })),
        syllabusPayloads[0].preview.importKey,
        'new-dup'
      ),
      'Duplicate syllabus bytes should be detected by importKey'
    );

    // Verify duplicate timetable meeting deduplication
    const deduped = mergeTimetableMeetings(tt.meetings, tt.meetings);
    assert.equal(deduped.meetings.length, 5);
    assert.equal(deduped.duplicateCount, 5);

    const draft: UnifiedDraftSnapshot = {
      semesterId: ctx0.semester.id,
      stage: 'review',
      semesterConfirmed: true,
      useSemesterYear: false,
      timetableSources: [{ id: 'tt-1', filename: 'fall2026.ics', status: 'ready', extraction: tt }],
      timetableMeetings: tt.meetings,
      timetableSourceByMeetingId: Object.fromEntries(tt.meetings.map(m => [m.id, 'tt-1'])),
      useSemesterDatesForTimetable: true,
      syllabusSources: syllabusPayloads.map(s => ({
        id: s.id,
        filename: s.filename,
        status: 'ready',
        preview: s.preview,
        draft: s.draft
      })),
      conflictResolutions: {}
    };

    const reconciled = reconcileSemesterDraft(draft, ctx0.semester, ctx0.courses);
    assert.equal(reconciled.courses.length, 5, 'Should merge all 5 courses across timetable + syllabi without duplicates');
    assert.equal(reconciled.conflicts.length, 0, 'Consistent MATH 2FM3 Tuesday 10:30-11:20 class should auto-reconcile');
    assert.equal(reconciled.requiredItems.length, 0, 'Zero redundant review questions for clean consistent sources');
    assert.equal(reconciled.canCommit, true);
    assert.ok(reconciled.courses.every(c => c.sources.includes('timetable') && c.sources.includes('syllabus')));

    // Prepare & commit atomically
    const prepared = prepareUnifiedCommitData(draft, reconciled, ctx0.courses);
    const commitInput = {
      semesterId: ctx0.semester.id,
      sourceRevision: ctx0.revision,
      syllabi: prepared.syllabi.map(entry => ({
        importKey: entry.importKey,
        filename: entry.filename,
        pdfBase64: syllabusPayloads.find(p => p.id === entry.syllabusSourceId)!.pdfBase64,
        courseId: entry.courseId,
        draft: entry.draft
      })),
      timetable: {
        useSemesterDates: true,
        meetings: prepared.timetableMeetings
      }
    };

    const result = await svc.commitSemesterOnboarding(commitInput);
    assert.equal(result.syllabiSaved, 5);
    assert.equal(result.meetingsChanged, 5);
    assert.equal(result.courseIds.length, 5);

    const ctx1 = await svc.getStudentContext({});
    assert.equal(ctx1.courses.length, 5, 'Exactly 5 courses saved');
    assert.equal(ctx1.assessments.length, 10, 'All 10 assessments saved');
    assert.equal(ctx1.documents.length, 5, 'All 5 syllabus documents saved');
    assert.equal(ctx1.sessions.length, 0, 'Zero automatic study sessions created');
    assert.equal(ctx1.proposals.length, 0, 'Zero pending study proposals created');

    const mathCourse = ctx1.courses.find(c => /2FM3/i.test(c.code));
    assert.ok(mathCourse);
    assert.equal(mathCourse.name, 'Financial Mathematics', 'Course name comes from syllabus');
    const mathClasses = (ctx1.academicActivities || []).filter(a => a.courseId === mathCourse.id && a.kind !== 'assessment' && a.confirmed);
    assert.equal(mathClasses.length, 1, 'Reconciled class saved once, not duplicated');

    // Retry the exact same commit — must be 100% idempotent with zero duplicates!
    const retry = await svc.commitSemesterOnboarding(commitInput);
    assert.equal(retry.syllabiSaved, 0);
    assert.equal(retry.syllabiReused, 5);
    assert.equal(retry.meetingsChanged, 0);

    const ctx2 = await svc.getStudentContext({});
    assert.equal(ctx2.courses.length, 5);
    assert.equal(ctx2.assessments.length, 10);
    assert.equal(ctx2.documents.length, 5);
    assert.equal(ctx2.sessions.length, 0);
  } finally {
    if (prevEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE = prevEmpty;
    ws.cleanup();
  }
});

test('Pass 13A: conflicting class times surface dual evidence and resolve cleanly in either direction', async () => {
  const ws = isolatedWorkspace();
  const prevEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const store = await openStore(ws.dbPath);
    const svc = createServices(store);
    await svc.updateSemester({ label: 'Fall 2026', start: '2026-09-01', end: '2026-12-18' });
    const ctx = await svc.getStudentContext({});

    // Timetable says Tuesday 10:30–11:20
    const meeting: TimetableMeeting = {
      id: 'tt-m1',
      code: 'MATH 2FM3',
      kind: 'lecture',
      section: 'C01',
      day: 2,
      start: '10:30',
      end: '11:20',
      location: 'BSB 147',
      recurrence: { start: '2026-09-01', end: '2026-12-18', interval: 1 },
      evidence: { page: 1, text: 'MATH 2FM3 LEC C01 Tue 10:30-11:20 BSB 147', method: 'row' },
      issues: [],
      include: true
    };

    // Syllabus says Tuesday 11:30 AM - 12:20 PM (conflict!)
    const pdfBase64 = makeSyllabusTxt({
      code: 'MATH 2FM3',
      name: 'Financial Mathematics',
      classLine: 'Lectures: Tuesday 11:30 AM - 12:20 PM in MDCL 1305',
      assessments: [{ title: 'Final Exam', date: '2026-12-12', weight: 100 }]
    });
    const preview = await svc.importSyllabus({ filename: 'math.txt', pdfBase64 });

    const baseDraft: UnifiedDraftSnapshot = {
      semesterId: ctx.semester.id,
      stage: 'review',
      semesterConfirmed: true,
      useSemesterYear: false,
      timetableSources: [{ id: 'tt-src', filename: 'schedule.png', status: 'ready' }],
      timetableMeetings: [meeting],
      timetableSourceByMeetingId: { 'tt-m1': 'tt-src' },
      useSemesterDatesForTimetable: true,
      syllabusSources: [{ id: 'syn-1', filename: 'math.txt', status: 'ready', preview, draft: structuredClone(preview.draft!) }],
      conflictResolutions: {}
    };

    const unresolved = reconcileSemesterDraft(baseDraft, ctx.semester);
    assert.equal(unresolved.conflicts.length, 1, 'Conflicting class times must be surfaced');
    assert.equal(unresolved.canCommit, false, 'Unresolved conflict blocks commit');
    const dual = evidenceForConflict(unresolved.conflicts[0]);
    assert.ok(dual.timetableEvidence.length > 0, 'Timetable evidence preserved');
    assert.ok(dual.syllabusEvidence.length > 0, 'Syllabus evidence preserved');

    // Resolve in favor of timetable
    const chooseTimetable = reconcileSemesterDraft(
      { ...baseDraft, conflictResolutions: { [unresolved.conflicts[0].id]: 'timetable' } },
      ctx.semester
    );
    assert.equal(chooseTimetable.requiredItems.length, 0);
    assert.equal(chooseTimetable.canCommit, true);
    const prepTT = prepareUnifiedCommitData(
      { ...baseDraft, conflictResolutions: { [unresolved.conflicts[0].id]: 'timetable' } },
      chooseTimetable
    );
    assert.equal(prepTT.timetableMeetings.length, 1);
    assert.equal(prepTT.syllabi[0].draft.activities?.length ?? 0, 0, 'Conflicting syllabus class excluded');

    // Resolve in favor of syllabus
    const chooseSyllabus = reconcileSemesterDraft(
      { ...baseDraft, conflictResolutions: { [unresolved.conflicts[0].id]: 'syllabus' } },
      ctx.semester
    );
    assert.equal(chooseSyllabus.canCommit, true);
    const prepSyl = prepareUnifiedCommitData(
      { ...baseDraft, conflictResolutions: { [unresolved.conflicts[0].id]: 'syllabus' } },
      chooseSyllabus
    );
    assert.equal(prepSyl.timetableMeetings.length, 0, 'Conflicting timetable meeting excluded');
    assert.equal(prepSyl.syllabi[0].draft.activities?.some(a => a.confirmed && a.schedule?.startTime === '11:30'), true);
  } finally {
    if (prevEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE = prevEmpty;
    ws.cleanup();
  }
});

test('Pass 13A: syllabi-only, timetable-only, atomic rollback on partial failure, and existing semester preservation', async () => {
  const ws = isolatedWorkspace();
  try {
    // Open seeded workspace (established semester with saved courses & study sessions)
    const store = await openStore(ws.dbPath);
    const svc = createServices(store);
    const establishedBefore = await svc.getStudentContext({});
    assert.ok(establishedBefore.courses.length > 0);
    assert.ok(establishedBefore.sessions.length > 0);

    // 1. Create a new semester for timetable-only onboarding
    const termA = await svc.createSemester({ label: 'Winter 2027', start: '2027-01-04', end: '2027-04-20' });
    await svc.selectSemester({ id: termA.id });
    const ctxA = await svc.getStudentContext({});

    const ttOnlyResult = await svc.commitSemesterOnboarding({
      semesterId: ctxA.semester.id,
      sourceRevision: ctxA.revision,
      syllabi: [],
      timetable: {
        useSemesterDates: true,
        meetings: [
          { id: 'tt-only-1', code: 'PHYS 1E03', kind: 'lecture', day: 1, start: '10:30', end: '11:20', location: 'PGCLL B138', issues: [], include: true }
        ]
      }
    });
    assert.equal(ttOnlyResult.meetingsChanged, 1);
    const afterA = await svc.getStudentContext({});
    assert.equal(afterA.courses.length, 1);
    assert.equal(afterA.courses[0].code, 'PHYS 1E03');
    assert.equal(afterA.sessions.length, 0);

    // Now enrich that timetable-created course via standalone syllabus import (reverse order / standalone check)
    const physBase64 = makeSyllabusTxt({
      code: 'PHYS 1E03',
      name: 'Waves, Electricity and Magnetic Fields',
      assessments: [{ title: 'Midterm', date: '2027-02-25', weight: 100 }]
    });
    const physPreview = await svc.importSyllabus({ filename: 'phys.txt', pdfBase64: physBase64 });
    await svc.confirmSyllabus({
      importKey: physPreview.importKey!,
      sourceRevision: afterA.revision,
      semesterId: afterA.semester.id,
      courseId: afterA.courses[0].id,
      filename: 'phys.txt',
      pdfBase64: physBase64,
      draft: physPreview.draft!
    });
    const afterEnrich = await svc.getStudentContext({});
    assert.equal(afterEnrich.courses.length, 1, 'No duplicate course created');
    assert.equal(afterEnrich.courses[0].name, 'Waves, Electricity and Magnetic Fields', 'Placeholder course name enriched from syllabus');

    // 2. Create another semester for atomic rollback + syllabi-only test
    const termB = await svc.createSemester({ label: 'Spring 2027', start: '2027-05-03', end: '2027-08-15' });
    await svc.selectSemester({ id: termB.id });
    const ctxB = await svc.getStudentContext({});

    const goodBase64 = makeSyllabusTxt({
      code: 'CHEM 1A03',
      name: 'Introductory Chemistry',
      assessments: [{ title: 'Quiz 1', date: '2027-06-01', weight: 100 }]
    });
    const badBase64 = makeSyllabusTxt({
      code: 'BIO 1A03',
      name: 'Cellular Biology',
      assessments: [{ title: 'Out of term exam', date: '2026-12-10', weight: 100 }]
    });
    const goodPreview = await svc.importSyllabus({ filename: 'chem.txt', pdfBase64: goodBase64 });
    const badPreview = await svc.importSyllabus({ filename: 'bio.txt', pdfBase64: badBase64 });

    const blobsBefore = readdirSync(store.uploadDirectory).length;
    await assert.rejects(
      () =>
        svc.commitSemesterOnboarding({
          semesterId: ctxB.semester.id,
          sourceRevision: ctxB.revision,
          syllabi: [
            { importKey: goodPreview.importKey!, filename: 'chem.txt', pdfBase64: goodBase64, draft: goodPreview.draft! },
            { importKey: badPreview.importKey!, filename: 'bio.txt', pdfBase64: badBase64, draft: badPreview.draft! }
          ]
        }),
      /outside the selected semester/
    );

    const ctxBAfterFail = await svc.getStudentContext({});
    assert.equal(ctxBAfterFail.courses.length, 0, 'Atomic rollback: failed second syllabus must not leave first course saved');
    assert.equal(ctxBAfterFail.documents.length, 0, 'Atomic rollback: no documents persisted');
    assert.equal(readdirSync(store.uploadDirectory).length, blobsBefore, 'Atomic rollback: newly written upload blobs cleaned up');

    // Now commit valid syllabi-only onboarding
    const sylOnlyResult = await svc.commitSemesterOnboarding({
      semesterId: ctxBAfterFail.semester.id,
      sourceRevision: ctxBAfterFail.revision,
      syllabi: [
        { importKey: goodPreview.importKey!, filename: 'chem.txt', pdfBase64: goodBase64, draft: goodPreview.draft! }
      ]
    });
    assert.equal(sylOnlyResult.syllabiSaved, 1);
    const ctxBAfterSuccess = await svc.getStudentContext({});
    assert.equal(ctxBAfterSuccess.courses.length, 1);
    assert.equal(ctxBAfterSuccess.sessions.length, 0);

    // 3. Verify established semester is completely untouched
    await svc.selectSemester({ id: establishedBefore.semester.id });
    const establishedAfter = await svc.getStudentContext({});
    assert.equal(establishedAfter.courses.length, establishedBefore.courses.length);
    assert.equal(establishedAfter.sessions.length, establishedBefore.sessions.length);
    assert.equal(establishedAfter.assessments.length, establishedBefore.assessments.length);
  } finally {
    ws.cleanup();
  }
});
