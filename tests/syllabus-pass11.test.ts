import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';
import { syllabusDraftSchema } from '../server/features/academic/academicSchema';
import { applyResolution, resolutionTasks } from '../shared/syllabusResolution';
import { reviewIssues } from '../shared/syllabusReview';
import { positionedPdf, positionedPdfPages } from './pdf-fixture';

const term = { start: '2026-09-01', end: '2026-12-22' };
function workspace() {
  const state = createSeed();
  state.semester = { ...state.semester, ...term };
  state.courses = [];
  return state;
}
const textImport = (filename: string, text: string, state = workspace()) =>
  importSyllabus({ filename, pdfBase64: Buffer.from(text).toString('base64') }, state);

test('a local contact block outweighs formatting and an opaque mailbox name, and keeps optional office hours linked', async () => {
  const pdfBase64 = positionedPdf([
    { text: 'HUMAN 2K03', y: 740 }, { text: 'The Society of Greece and Rome', y: 722 }, { text: 'Fall 2026', y: 704 },
    { text: 'Instructor Information', y: 670 }, { text: 'Julia de Milliano', y: 653 },
    { text: 'Email: demillij@example.edu', y: 636 }, { text: 'Office: TSH 729', y: 619 }, { text: 'Office Hours: We. 12:30-1:30', y: 602 },
    { text: 'Teaching Assistants', y: 567 }, { text: 'Julia Milani', y: 550 }, { text: 'Email: section3@example.edu', y: 533 },
    { text: 'Office Hours: Wednesday 13:30-14:30', y: 516 }, { text: 'Academic Integrity', y: 476 },
    { text: 'Email: conduct@example.edu', y: 458 },
  ]);
  const draft = (await importSyllabus({ filename: 'course.pdf', pdfBase64 }, workspace())).draft!;
  const people = draft.details?.people ?? [];
  assert.deepEqual(people.map(({ name, role, email, office }) => [name, role, email, office]), [
    ['Julia de Milliano', 'instructor', 'demillij@example.edu', 'TSH 729'],
    ['Julia Milani', 'ta', 'section3@example.edu', undefined],
  ]);
  const hours = draft.activities?.filter(row => row.kind === 'officeHours') ?? [];
  assert.deepEqual(hours.map(row => row.contactId), people.map(person => person.id));
  assert.ok(hours.every(row => row.optional && !row.confirmed));
  assert.equal(hours[0].schedule, undefined);
  assert.equal(hours[1].schedule?.startTime, '13:30');
  assert.equal(resolutionTasks(draft, term).length, 0);
  assert.ok(syllabusDraftSchema.safeParse(draft).success);
});

test('named fields use verified same-course email history and leave unrelated addresses and timetable gaps optional', async () => {
  const state = workspace();
  state.courses = [{ ...createSeed().courses[0], code: 'ART 301', name: 'Printmaking',
    details: { people: [{ id: 'existing', name: 'Alex Chan', email: 'studio3@example.edu' }] } }];
  const draft = (await textImport('handout.txt', [
    'Course code: ART 301', 'Course name: Printmaking', 'Fall 2026',
    'Contact email: studio3@example.edu', 'Registration: registration@example.edu',
    'Lectures: 2 hours per week.',
  ].join('\n'), state)).draft!;
  assert.deepEqual(draft.details?.people?.map(row => [row.name, row.email]), [
    ['Alex Chan', 'studio3@example.edu'], [undefined, 'registration@example.edu'],
  ]);
  assert.equal(draft.activities?.find(row => row.kind === 'lecture')?.schedule, undefined);
  assert.deepEqual(resolutionTasks(draft, term), []);
  assert.equal(reviewIssues(draft, state).some(issue => issue.blocking), false);
});

test('weekly table notes rejoin cells and bullets without mixing reading and topic columns', async () => {
  const notes = [
    { text: 'Week 1:', y: 634 }, { text: '- Introduction to', x: 160, y: 634 }, { text: '- Introduction', x: 330, y: 634 },
    { text: 'the course', x: 160, y: 618 }, { text: '- Chapter 1', x: 330, y: 618 },
    { text: 'Week 3: Sparta;', y: 583 }, { text: '- Sparta', x: 160, y: 583 }, { text: 'Warfare', y: 567 },
    { text: 'Week 4: Slavery', y: 533 }, { text: '- Slavery in', x: 160, y: 533 }, { text: '- Additional', x: 330, y: 533 },
    { text: 'Greece', x: 160, y: 517 }, { text: 'Readings on the site', x: 330, y: 517 },
  ];
  const pdfBase64 = positionedPdf([{ text: 'HIST 303 - Topics in History' }, { text: 'Fall 2026' }, ...notes]);
  const draft = (await importSyllabus({ filename: 'course.pdf', pdfBase64 }, workspace())).draft!;
  const topic = (week: number) => draft.knowledge?.find(note => note.kind === 'topic' && note.week === week);
  assert.equal(topic(1)?.text, 'Week 1 — Introduction to the course');
  assert.equal(topic(3)?.text, 'Week 3 — Sparta; Warfare');
  assert.equal(topic(4)?.text, 'Week 4 — Slavery in Greece');
  assert.ok(draft.knowledge?.some(note => note.kind === 'reading' && note.week === 4 && note.text.includes('Additional Readings on the site')));
  assert.ok(topic(1)?.evidence.some(row => row.text.includes('\t- Introduction to\t- Introduction')));
});

test('a late penalty follows a page boundary through its exception and flags a genuinely incomplete rule', async () => {
  const pdfBase64 = positionedPdfPages([
    { lines: [{ text: 'MEDIA 203 - Documentary' }, { text: 'Fall 2026' },
      { text: 'Late Assignments / Policy', y: 143 }, { text: 'Late submissions lose 5% per day unless', y: 122 },
      { text: 'Page 1 of 2', y: 38 }] },
    { lines: [{ text: 'an extension has already been approved by the instructor.', y: 723 },
      { text: 'If the upload fails, keep the receipt and contact the instructor.', y: 707 },
      { text: 'Attendance Policy', y: 665 }, { text: 'Attendance is required except when', y: 648 }] },
  ]);
  const draft = (await importSyllabus({ filename: 'documentary.pdf', pdfBase64 }, workspace())).draft!;
  const penalty = draft.knowledge?.find(note => note.kind === 'policy' && note.text.includes('5%'));
  assert.ok(penalty?.text.includes('unless an extension has already been approved'));
  assert.ok(penalty?.text.includes('keep the receipt'));
  assert.equal(penalty?.completeness, undefined);
  assert.deepEqual([...new Set(penalty?.evidence.map(row => row.page))], [1, 2]);
  assert.ok(draft.knowledge?.some(note => note.text.endsWith('except when') && note.completeness === 'partial'));
});

test('course identity preserves both cover and filename evidence while rejecting incidental years and dates', async () => {
  const draft = (await textImport('2AR1-Adaptability_Fall 2026.txt', [
    'Human 2PS1', 'Adaptability and Resilience', 'Office phone: 555-2026-2000',
    'Fall course materials copyright 2000', 'Assignment 1 due October 12, worth 20%',
    'October 20 to October 23: Reading Week - no classes',
  ].join('\n'))).draft!;
  assert.equal(draft.details?.term, 'Fall 2026');
  assert.equal(draft.assessments.find(row => row.title === 'Assignment 1')?.dueDate, '2026-10-12');
  assert.equal(draft.assessments.some(row => row.dueDate === '2026-10-20'), false);
  const tasks = resolutionTasks(draft, term);
  assert.deepEqual(tasks.map(row => row.field), ['courseCode']);
  assert.deepEqual(tasks[0].candidates.map(row => row.value), ['HUMAN 2PS1', 'HUMAN 2AR1']);
  assert.match(tasks[0].candidates[0].evidence![0].text, /2PS1/);
  assert.match(tasks[0].candidates[1].label, /filename/);
  assert.equal(applyResolution(draft, term, 'courseCode', { kind: 'candidate', value: 'HUMAN 2AR1' }).courseCode, 'HUMAN 2AR1');
});

test('two contact columns on the same baselines keep their attributes separate', async () => {
  const pdfBase64 = positionedPdf([
    { text: 'ECON 304 - Public Finance', y: 738 }, { text: 'Fall 2026', y: 720 },
    { text: 'Instructor:', y: 673 }, { text: 'Teaching Assistant:', x: 340, y: 673 },
    { text: 'Morgan Ellis', y: 655 }, { text: 'Kim Rivera', x: 340, y: 655 },
    { text: 'Email: office304@example.edu', y: 637 }, { text: 'Email: labs4@example.edu', x: 340, y: 637 },
    { text: 'Office: Hall 106', y: 619 }, { text: 'Office: Hall 211', x: 340, y: 619 },
  ]);
  const draft = (await importSyllabus({ filename: 'course.pdf', pdfBase64 }, workspace())).draft!;
  assert.deepEqual(draft.details?.people?.map(({ name, email, office }) => [name, email, office]), [
    ['Morgan Ellis', 'office304@example.edu', 'Hall 106'], ['Kim Rivera', 'labs4@example.edu', 'Hall 211'],
  ]);
});

test('displaced multiline grading cells recover grouped weights and preserve per-item evidence', async () => {
  const pdfBase64 = positionedPdf([
    { text: 'BIO 304 - Environment', y: 740 }, { text: 'Fall 2026', y: 720 },
    { text: 'Assignment/Evaluation', y: 676 }, { text: 'Value', x: 326, y: 676 }, { text: 'Due Date', x: 433, y: 676 },
    { text: 'Field Journal', y: 650 }, { text: '30%', x: 326, y: 650 }, { text: 'October 8', x: 433, y: 650 },
    { text: 'Two Written Quizzes', y: 624 }, { text: 'in class', y: 609 }, { text: '70%', x: 326, y: 609 },
    { text: '(35% for Quiz 1 and 35% for Quiz 2).', y: 594 },
  ]);
  const draft = (await importSyllabus({ filename: 'course.pdf', pdfBase64 }, workspace())).draft!;
  assert.deepEqual(draft.assessments.map(row => [row.title, row.weightPercent, row.dueDate, row.parentTitle]), [
    ['Field Journal', 30, '2026-10-08', undefined],
    ['Two Written Quizzes in class', 70, null, undefined],
    ['Quiz 1', 35, null, 'Two Written Quizzes in class'],
    ['Quiz 2', 35, null, 'Two Written Quizzes in class'],
  ]);
  assert.ok(draft.assessments[2].evidence?.some(row => row.text.includes('35% for Quiz 1')));
});

test('a two-season cover gives a two-year teaching period and matching dates use the selected semester', async () => {
  const state = workspace();
  state.semester.end = '2027-04-30';
  const draft = (await textImport('BIO 301A FALL 2026.txt', [
    'BIO 301A', 'Field Biology', 'Fall/Winter 2026/27',
    'Teaching begins September 10, 2026',
    'Assignment 1 due November 3, worth 20%', 'Assignment 2 due February 8, worth 30%',
  ].join('\n'), state)).draft!;
  assert.equal(draft.courseCode, 'BIO 301A');
  assert.equal(draft.details?.term, '2026–2027');
  assert.deepEqual(draft.assessments.map(row => row.dueDate), ['2026-11-03', '2027-02-08']);
});

test('an office identifier or a code mentioned only in an equivalence note is not the course identity', async () => {
  const draft = (await textImport('outline.txt', [
    'Syllabus', 'Instructor:', '• Morgan Ellis', '• O�ice: ENG 3004', '• Email: mail12@example.edu',
    'Note: STAT 302 is equivalent to MATH 302.',
  ].join('\n'))).draft!;
  assert.equal(draft.courseCode, null);
  assert.equal(draft.courseName, null);
  assert.equal(draft.details?.people?.[0].name, 'Morgan Ellis');
  assert.equal(draft.details?.people?.[0].email, 'mail12@example.edu');
  assert.equal(draft.details?.people?.[0].office, undefined);
});
