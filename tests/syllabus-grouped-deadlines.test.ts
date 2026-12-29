import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importSyllabus } from '../server/features/academic/syllabus';
import {
  applyGroupPairing,
  applyResolution,
  groupReviewSummary,
  mergeDraftAssessments,
  previewMergeAssessments,
  resolutionTasks,
  splitDraftAssessment,
} from '../shared/syllabusResolution';
import type { StudentContext } from '../shared/types';

function makeState(start = '2026-09-01', end = '2026-12-31'): StudentContext {
  return {
    revision: 1,
    today: '2026-09-15',
    profile: {
      id: 'student-1',
      name: 'Student',
      timezone: 'America/Toronto',
      semesterStart: start,
      semesterEnd: end,
      preferredSessionMinutes: 60,
      studyPreference: 'afternoon',
    },
    semester: { id: 'fall-2026', label: 'Fall 2026', start, end },
    courses: [],
    assessments: [],
    goals: [],
    availability: [],
    commitments: [],
    sessions: [],
    logs: [],
    checkIns: [],
    proposals: [],
    documents: [],
  };
}

test('Screenshot regression: What’s the Problem? Cumulative Project separates named children, surfaces competing dates, and never suggests parent 50% on children', async () => {
  const pdfPath = 'data/syllabus-corpus/problem-solving.pdf';
  assert.ok(fs.existsSync(pdfPath), 'Expected problem-solving.pdf fixture');
  const state = makeState();
  const imported = await importSyllabus(
    { filename: 'problem-solving.pdf', pdfBase64: fs.readFileSync(pdfPath).toString('base64') },
    state,
  );
  const draft = imported.draft!;
  const parentIdx = draft.assessments.findIndex(a => a.aggregate && /Cumulative Project/i.test(a.title));
  assert.ok(parentIdx >= 0, 'Expected Cumulative Project parent group');
  const parent = draft.assessments[parentIdx];
  assert.equal(parent.weightPercent, 50);
  assert.equal(parent.dueDate, null);

  const children = draft.assessments.filter(a => !a.aggregate && a.parentTitle === parent.title);
  assert.equal(children.length, 2, 'Expected two distinct deliverables under Cumulative Project');

  const problemStmt = children.find(c => /problem statement/i.test(c.title));
  const memo = children.find(c => /action pathways memo/i.test(c.title));
  assert.ok(problemStmt, 'Expected Problem statement child');
  assert.ok(memo, 'Expected source-backed Action pathways memo child (not generic Project 2)');

  // Problem statement: competing Nov 6 (detailed instructions) vs Nov 9 (grading summary)
  assert.equal(problemStmt.dueDate, null);
  assert.equal(problemStmt.deadlineStatus, 'conflicting');
  assert.deepEqual([...(problemStmt.dateOptions ?? [])].sort(), ['2026-11-06', '2026-11-09']);
  assert.equal(problemStmt.weightPercent, null);
  assert.ok(
    !(problemStmt.weightSuggestions ?? []).some(s => s.value === 50),
    'Must never suggest parent 50% weight on Problem statement',
  );

  // Action pathways memo & reflection: corroborated Dec 3
  assert.equal(memo.dueDate, '2026-12-03');
  assert.equal(memo.deadlineStatus, 'stated');
  assert.equal(memo.weightPercent, null);
  assert.ok(
    !(memo.weightSuggestions ?? []).some(s => s.value === 50),
    'Must never suggest parent 50% weight on memo child',
  );

  // Resolution tasks: exactly 1 date conflict for Problem statement, 0 bogus weight tasks
  const tasks = resolutionTasks(draft, state.semester);
  const weightTasks = tasks.filter(t => t.field === 'weight');
  assert.equal(weightTasks.length, 0, 'Must not emit bogus 50% weight tasks on children');
  const dateTask = tasks.find(t => t.field === 'date' && /problem statement/i.test(t.entity));
  assert.ok(dateTask && dateTask.required, 'Expected required deadline conflict task for Problem statement');
  assert.deepEqual(
    dateTask.candidates.map(c => c.value).sort(),
    ['2026-11-06', '2026-11-09'],
  );
  assert.ok(
    dateTask.candidates.some(c => c.displayLabel === 'Friday, November 6, 2026 · detailed instructions'),
    `Expected readable detailed instructions label, got ${JSON.stringify(dateTask.candidates.map(c => c.displayLabel))}`,
  );
  assert.ok(
    dateTask.candidates.some(c => c.displayLabel === 'Monday, November 9, 2026 · grading summary'),
    `Expected readable grading summary label, got ${JSON.stringify(dateTask.candidates.map(c => c.displayLabel))}`,
  );

  // Group summary
  const summary = groupReviewSummary(draft, parentIdx, tasks);
  assert.equal(summary?.statusLabel, '1 deadline conflict');

  // Resolving Problem statement clears all required tasks
  const resolved = applyResolution(draft, state.semester, dateTask.id, { kind: 'candidate', value: '2026-11-06' });
  assert.equal(resolutionTasks(resolved, state.semester).filter(t => t.required).length, 0);
  const resolvedStmt = resolved.assessments.find(a => /problem statement/i.test(a.title));
  assert.equal(resolvedStmt?.dueDate, '2026-11-06');
});

test('Clear one-to-one pairing imports cleanly with zero required correction actions', async () => {
  const text = [
    'HIST 2A03',
    'Modern History',
    'Fall 2026',
    '',
    'Assessment',
    '1. Active Learning Exercises: 30% (2 exercises x 15%/exercise = 30%), September 28, October 26.',
    '2. Midterm Exam: 30%, due October 15.',
    '3. Research Essay: 40%, due December 1.',
  ].join('\n');
  const state = makeState();
  const imported = await importSyllabus(
    { filename: 'hist-2a03-clean.txt', pdfBase64: Buffer.from(text, 'utf8').toString('base64') },
    state,
  );
  const draft = imported.draft!;
  const tasks = resolutionTasks(draft, state.semester);
  assert.equal(tasks.filter(t => t.required).length, 0, 'Clean one-to-one syllabus should need zero required edits');
  const ex1 = draft.assessments.find(a => /Active Learning Exercise 1/i.test(a.title));
  const ex2 = draft.assessments.find(a => /Active Learning Exercise 2/i.test(a.title));
  assert.equal(ex1?.dueDate, '2026-09-28');
  assert.equal(ex2?.dueDate, '2026-10-26');
  assert.equal(draft.assessments.find(a => /Midterm Exam/i.test(a.title))?.dueDate, '2026-10-15');
  assert.equal(draft.assessments.find(a => /Research Essay/i.test(a.title))?.dueDate, '2026-12-01');
});

test('Two dates and two named children without per-child prose dates stay open with a proposed pairing for review', async () => {
  const text = [
    'SOCIOL 3B03',
    'Social Inquiry',
    'Fall 2026',
    '',
    'Assessment',
    '1. Research Project, 40%, due October 20 and November 25 via Avenue.',
    'There are two phases to this assignment. The first is a "Literature Review" covering five articles.',
    'The second step is a "Final Report" presenting your analysis. Release date for prompts is October 1.',
    'Late grace period extends 2 days after submission.',
    '2. Final Exam, 60%, due December 10.',
  ].join('\n');
  const state = makeState();
  const imported = await importSyllabus(
    { filename: 'sociol-3b03-ambiguous.txt', pdfBase64: Buffer.from(text, 'utf8').toString('base64') },
    state,
  );
  const draft = imported.draft!;
  const parentIdx = draft.assessments.findIndex(a => a.aggregate && /Research Project/i.test(a.title));
  assert.ok(parentIdx >= 0, 'Expected Research Project parent');
  const parent = draft.assessments[parentIdx];
  const children = draft.assessments.filter(a => !a.aggregate && a.parentTitle === parent.title);
  assert.equal(children.length, 2);

  // Equal count alone must NOT auto-assign due dates!
  for (const child of children) {
    assert.equal(child.dueDate, null, `${child.title} must stay undated until confirmed`);
    assert.equal(child.deadlineStatus, 'ambiguous');
    assert.deepEqual([...(child.dateOptions ?? [])].sort(), ['2026-10-20', '2026-11-25']);
    assert.equal(child.weightPercent, null);
    assert.ok(!(child.dateOptions ?? []).includes('2026-10-01'), 'Release date must not appear as deadline option');
  }

  const tasks = resolutionTasks(draft, state.semester);
  const summary = groupReviewSummary(draft, parentIdx, tasks);
  assert.equal(summary?.statusLabel, '2 suggested dates');
  assert.equal(summary?.proposedPairing?.length, 2);

  // Student can apply proposed pairing in one action
  const paired = applyGroupPairing(draft, state.semester, summary!.proposedPairing!);
  assert.equal(paired.assessments.find(a => /Literature Review/i.test(a.title))?.dueDate, '2026-10-20');
  assert.equal(paired.assessments.find(a => /Final Report/i.test(a.title))?.dueDate, '2026-11-25');

  // Or student can leave a child open
  const firstTask = tasks.find(t => t.field === 'date' && /Literature Review/i.test(t.entity))!;
  const leftOpen = applyResolution(draft, state.semester, firstTask.id, { kind: 'unresolved' });
  assert.equal(leftOpen.assessments.find(a => /Literature Review/i.test(a.title))?.dueDate, null);
  assert.equal(leftOpen.assessments.find(a => /Literature Review/i.test(a.title))?.reviewDecisions?.date, 'left-open');
});

test('Split and Merge helpers retain original evidence, parent link, and preview disagreements', () => {
  const draft: NonNullable<Awaited<ReturnType<typeof importSyllabus>>['draft']> = {
    courseCode: 'TEST 101',
    courseName: 'Testing',
    warnings: [],
    assessments: [
      { title: 'Capstone', dueDate: null, weightPercent: 50, aggregate: true, evidence: [{ page: 2, text: 'Capstone 50%', method: 'row' }] },
      {
        title: 'Proposal & Presentation',
        dueDate: null,
        weightPercent: null,
        parentTitle: 'Capstone',
        dateOptions: ['2026-10-15', '2026-11-20'],
        deadlineStatus: 'ambiguous',
        evidence: [{ page: 2, text: 'Proposal & Presentation due Oct 15 and Nov 20', method: 'row' }],
      },
    ],
  };

  // Split
  const split = splitDraftAssessment(draft, 1, ['Proposal', 'Presentation']);
  assert.equal(split.assessments.length, 3);
  assert.equal(split.assessments[1].title, 'Proposal');
  assert.equal(split.assessments[2].title, 'Presentation');
  assert.equal(split.assessments[1].parentTitle, 'Capstone');
  assert.equal(split.assessments[2].parentTitle, 'Capstone');
  assert.equal(split.assessments[1].evidence?.[0]?.text, 'Proposal & Presentation due Oct 15 and Nov 20');
  assert.equal(split.assessments[2].evidence?.[0]?.text, 'Proposal & Presentation due Oct 15 and Nov 20');

  // Merge preview with disagreement
  const withDates = {
    ...split,
    assessments: split.assessments.map((a, i) =>
      i === 1 ? { ...a, dueDate: '2026-10-15', weightPercent: 20 } :
      i === 2 ? { ...a, dueDate: '2026-11-20', weightPercent: 30 } : a,
    ),
  };
  const preview = previewMergeAssessments(withDates, 1, 2);
  assert.equal(preview?.dateConflict, true);
  assert.equal(preview?.weightConflict, true);
  assert.deepEqual(preview?.dates, ['2026-10-15', '2026-11-20']);
  assert.deepEqual(preview?.weights, [20, 30]);

  const merged = mergeDraftAssessments(withDates, 1, 2);
  assert.equal(merged.assessments.length, 2);
  assert.equal(merged.assessments[1].parentTitle, 'Capstone');
  assert.equal(merged.assessments[1].deadlineStatus, 'conflicting');
  assert.deepEqual(merged.assessments[1].dateOptions, ['2026-10-15', '2026-11-20']);
  assert.deepEqual(merged.assessments[1].weightOptions, [20, 30]);
});
