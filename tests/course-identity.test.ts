import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';

// Invented course codes in cover formats first seen in collected public outlines (Pass 15A).
// The forms are generic; none of these codes or titles appear in production logic.
const term = { start: '2026-09-01', end: '2026-12-22' };
function workspace() {
  const state = createSeed();
  state.semester = { ...state.semester, ...term };
  state.courses = [];
  return state;
}
async function identity(filename: string, lines: string[]) {
  const { draft } = await importSyllabus({ filename, pdfBase64: Buffer.from(lines.join('\n')).toString('base64') }, workspace());
  assert.ok(draft);
  return draft;
}
const body = ['Instructor: Dr. Example', 'Email: example@university.ca', 'Office: ROOM B204', 'Assessment\tWeight', 'Final exam\t40%'];

test('a two-word subject on the cover line is one course code', async () => {
  const draft = await identity('outline.txt', ['CHEM ENG 3Q04', 'Reactor Design', 'Fall 2026', ...body]);
  assert.equal(draft.courseCode, 'CHEM ENG 3Q04');
  assert.equal(draft.courseName, 'Reactor Design');
  assert.equal(draft.courseCodeOptions, undefined);
  const withTerm = await identity('outline.txt', ['CHEM ENG 3Q04', 'Reactor Design – Fall 2026', ...body]);
  assert.equal(withTerm.courseName, 'Reactor Design');
  assert.equal(withTerm.details?.term, 'Fall 2026');
});

test('a course number that starts with a letter is recognized in either case of subject', async () => {
  const upper = await identity('K415-Outline-Fall-2026.txt', ['COMMERCE K415', 'Health Systems Strategy', 'Fall 2026 Course Outline', ...body]);
  assert.equal(upper.courseCode, 'COMMERCE K415');
  assert.equal(upper.courseName, 'Health Systems Strategy');
  const title = await identity('K415-Outline-Fall-2026.txt', ['Commerce K415', 'Health Systems Strategy', 'Fall 2026 Course Outline', ...body]);
  assert.equal(title.courseCode, 'COMMERCE K415');
  assert.equal(title.courseName, 'Health Systems Strategy');
});

test('document words and years in a filename are not course-code evidence', async () => {
  const outline = await identity('Course-Outline-5B02-2026-2027.txt', ['COURSE CODE', 'Fall 2026', 'Course Outline - Template', 'BIOLOGY 5B02', 'Cell Signalling', ...body]);
  assert.equal(outline.courseCode, 'BIOLOGY 5B02');
  assert.equal(outline.courseCodeOptions, undefined);
  const year = await identity('BIOL5B02_2026_Course_Outline.txt', ['BIOL 5B02', 'Cell Signalling', 'Fall 2026', ...body]);
  assert.equal(year.courseCode, 'BIOL 5B02');
  assert.equal(year.courseCodeOptions, undefined);
});

test('an abbreviated and a full subject for the same number resolve to the fuller code', async () => {
  const draft = await identity('outline.txt', ['CE 2XY3', 'Fall 2026', 'Course Outline', 'Civil Engineering', 'CIVENG 2XY3', 'Hydraulics', ...body]);
  assert.equal(draft.courseCode, 'CIVENG 2XY3');
  assert.equal(draft.courseCodeOptions, undefined);
  assert.equal(draft.courseName, 'Hydraulics');
});

test('a bare cover number takes its subject from a filename code with the same number', async () => {
  const draft = await identity('Outline-2026-CE-3Z06-Smith.txt', ['3Z06', 'Fall 2026', 'Course Outline', '3Z06', 'Soil Mechanics',
    'Lectures: JHE 212A', ...body]);
  assert.equal(draft.courseCode, 'CE 3Z06');
  assert.equal(draft.courseName, 'Soil Mechanics');
  assert.equal(draft.courseCodeOptions, undefined);
});

test('real conflicts still ask the student, and labelled non-course lines stay excluded', async () => {
  const conflict = await identity('HIST 210 outline.txt', ['ECON 310', 'Market Design', 'Fall 2026', ...body]);
  assert.equal(conflict.courseCode, null);
  assert.deepEqual(conflict.courseCodeOptions?.map(option => option.value).sort(), ['ECON 310', 'HIST 210']);
  const noCode = await identity('notes.txt', ['ROOM B204', 'FALL TERM 2026', 'Weekly notes', ...body]);
  assert.equal(noCode.courseCode, null);
  const sameNumberDifferentSubject = await identity('outline.txt', ['ECON 2A03', 'Fall 2026', 'HIST 2A03', 'Pricing', ...body]);
  assert.equal(sameNumberDifferentSubject.courseCode, null);
});
