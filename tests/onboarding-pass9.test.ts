import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { courseColorPalette, defaultStudyWorkload, nextCourseColor } from '../shared/studyWorkload';
import { academicDeadlines, academicOccurrences } from '../shared/academicCalendar';

const syllabusFile = (filename: string, lines: string[]) => ({
  filename,
  pdfBase64: Buffer.from(lines.join('\n'), 'utf8').toString('base64')
});

test('bulk onboarding on an empty workspace never auto-populates study sessions and runs workload forecast independently', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass9-onboarding-'));
  const previousEmpty = process.env.MOTION_EMPTY_WORKSPACE;
  process.env.MOTION_EMPTY_WORKSPACE = '1';
  try {
    const dbPath = join(dir, 'empty.json');
    const store = await openStore(dbPath);
    const api = createServices(store);

    const initial = store.read();
    assert.equal(initial.courses.length, 0);
    assert.equal(initial.sessions.length, 0);
    assert.equal(initial.proposals.length, 0);

    // Set deterministic Fall 2026 term and start-of-term planning date.
    await api.updateSemester({ label: 'Fall 2026', start: '2026-09-08', end: '2026-12-18' });
    await store.mutate(s => { s.today = '2026-09-08'; });

    const syllabi = [
      syllabusFile('BIOL101.txt', [
        'BIOL 101 - Introductory Biology',
        'Fall 2026',
        'Lectures: Monday and Wednesday 10:00 AM - 11:30 AM',
        'Assessments',
        'Lab Report 1: October 2, 2026 (15%)',
        'Midterm Exam: October 21, 2026 (30%)',
        'Final Exam: December 11, 2026 (40%)'
      ]),
      syllabusFile('HIST205.txt', [
        'HIST 205 - Modern World History',
        'Fall 2026',
        'Lectures: Tuesday and Thursday 1:00 PM - 2:30 PM',
        'Assessments',
        'Primary Source Essay: October 15, 2026 (25%)',
        'Research Paper: November 19, 2026 (35%)',
        'Participation: Date TBA (10%)'
      ]),
      syllabusFile('STAT210.txt', [
        'STAT 210 - Applied Statistics',
        'Fall 2026',
        'Lectures: Monday and Wednesday 2:00 PM - 3:00 PM',
        'Assessments',
        'Problem Set 1: September 28, 2026 (15%)',
        'Midterm Test: October 23, 2026 (30%)',
        'Final Exam: December 14, 2026 (45%)'
      ])
    ];

    // Step 1 & 2: Bulk import & confirm sequentially using fresh revisions
    const savedCourseIds: string[] = [];
    for (const file of syllabi) {
      const preview = await api.importSyllabus(file);
      assert.ok(preview.draft?.courseCode && preview.draft?.courseName, file.filename);
      const draft = structuredClone(preview.draft!);
      for (const activity of draft.activities || []) {
        if (activity.schedule && !activity.optional) activity.confirmed = true;
      }
      const latest = await api.getStudentContext({});
      const confirmed = await api.confirmSyllabus({
        importKey: preview.importKey!,
        sourceRevision: latest.revision,
        semesterId: latest.semester.id,
        filename: file.filename,
        pdfBase64: file.pdfBase64,
        draft
      });
      savedCourseIds.push(confirmed.courseId);
    }

    assert.equal(savedCourseIds.length, 3);
    let afterImport = store.read();
    assert.equal(afterImport.courses.length, 3);
    // Distinct colors assigned across imported courses
    assert.equal(new Set(afterImport.courses.map(c => c.color)).size, 3);
    // Confirmed classes & deadlines exist, ZERO study sessions!
    assert.ok(academicOccurrences(afterImport, '2026-09-08', '2026-09-18').filter(a => a.confirmed).length >= 6);
    assert.ok(academicDeadlines(afterImport).length >= 7);
    assert.equal(afterImport.sessions.length, 0, 'Confirming syllabi must not auto-populate study sessions');
    assert.equal(afterImport.proposals.length, 0, 'Confirming syllabi on unscheduled term must not create study proposals');

    // Step 3: Save optional study hours & preferences — still ZERO study sessions!
    await api.saveStudyPreferences({
      profile: {
        name: afterImport.profile.name,
        preferredSessionMinutes: afterImport.profile.preferredSessionMinutes,
        studyPreference: 'evening',
        classGapStudy: afterImport.profile.classGapStudy,
        studyWorkload: { ...defaultStudyWorkload, weeklyMinutes: 720 },
        studyPlanning: afterImport.profile.studyPlanning
      },
      availability: [1, 2, 3, 4, 5].map(weekday => ({
        id: `wd-${weekday}`, weekday, startTime: '18:00', endTime: '21:00'
      }))
    });
    afterImport = store.read();
    assert.equal(afterImport.availability.length, 5);
    assert.equal(afterImport.sessions.length, 0, 'Saving onboarding preferences must not auto-populate study sessions');

    // Adding a personal commitment still must not trigger study sessions
    const commitProposal = await api.previewCommitmentChange({
      kind: 'add',
      title: 'Part-time shift',
      category: 'work',
      applyIfUnchanged: true,
      start: '2026-09-12T10:00:00-04:00',
      end: '2026-09-12T15:00:00-04:00'
    });
    assert.equal(commitProposal.status, 'applied');
    assert.equal(commitProposal.changes.length, 0);
    assert.equal(store.read().sessions.length, 0);

    // Adding another manual course after a commitment still must not trigger study sessions
    const manual = await api.saveCourse({
      code: 'PHIL 100', name: 'Critical Thinking', color: nextCourseColor(store.read().courses.map(c => c.color)),
      difficulty: 2, confidence: 4, targetGrade: 88
    });
    await api.saveAssessment({ courseId: manual.id, title: 'Reflection 1', dueDate: '2026-10-09', weightPercent: 20 });
    assert.equal(store.read().sessions.length, 0, 'Manual course & assessment must not auto-populate study sessions');

    // Workload forecasting works independently with zero booked sessions and writes zero bytes
    const bytesBefore = await readFile(dbPath);
    const outlook = await api.getWorkloadOutlook({});
    assert.ok(outlook.items.length >= 7, 'Workload outlook should include all dated assessments without any study sessions');
    assert.deepEqual(await readFile(dbPath), bytesBefore);

    // Contextual opt-in: generating a plan requires explicit preview & approval before populating calendar
    const plan = await api.generateSemesterPlan({ start: store.read().today, end: store.read().semester.end });
    assert.equal(plan.status, 'pending');
    assert.ok(plan.changes.length > 0, 'Explicit study plan preview should propose sessions');
    assert.equal(store.read().sessions.length, 0, 'Pending proposal must not populate sessions before approval');

    await api.applyScheduleChanges({ proposalId: plan.id, approved: true });
    assert.ok(store.read().sessions.length > 0, 'Approved study plan populates sessions');
  } finally {
    if (previousEmpty === undefined) delete process.env.MOTION_EMPTY_WORKSPACE;
    else process.env.MOTION_EMPTY_WORKSPACE = previousEmpty;
    await rm(dir, { recursive: true, force: true });
  }
});

test('creating a new semester from an established workspace keeps existing records intact and leaves the new term unpopulated', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pass9-established-'));
  try {
    const store = await openStore(join(dir, 'demo.json'));
    const api = createServices(store);
    const established = store.read();
    const establishedSessions = established.sessions.length;
    assert.ok(establishedSessions > 0, 'Demo workspace starts populated');

    const winter = await api.createSemester({ label: 'Winter 2027', start: '2027-01-05', end: '2027-04-30' });
    await api.selectSemester({ id: winter.id });
    const course = await api.saveCourse({
      code: 'CS 310', name: 'Algorithms', color: courseColorPalette[0],
      difficulty: 4, confidence: 3, targetGrade: 85
    });
    await api.saveAssessment({ courseId: course.id, title: 'Midterm', dueDate: '2027-02-18', weightPercent: 30 });
    assert.equal(store.read().sessions.length, 0, 'New semester must not auto-populate study sessions');

    await api.selectSemester({ id: established.semester.id });
    assert.equal(store.read().sessions.length, establishedSessions, 'Established semester sessions preserved');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('nextCourseColor cycles cleanly across the shared accessible palette', () => {
  const assigned: string[] = [];
  for (let i = 0; i < courseColorPalette.length; i++) {
    assigned.push(nextCourseColor(assigned));
  }
  assert.equal(new Set(assigned).size, courseColorPalette.length);
  assert.equal(nextCourseColor(assigned), courseColorPalette[0]);
});
