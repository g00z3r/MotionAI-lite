import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeed } from '../server/core/seed';
import { columnsFromHeader, type PdfLayout, type PdfRow } from '../server/features/academic/pdfLayout';
import { importSyllabus } from '../server/features/academic/syllabus';
import { interpretSyllabus } from '../server/features/academic/syllabusInterpreter';
import { parseCourseCode, resolveCourseIdentity } from '../shared/courseIdentity';

function makeState(start = '2026-09-01', end = '2026-12-22') {
  const state = createSeed();
  state.semester = { ...state.semester, start, end };
  state.courses = [];
  return state;
}

function makeLayout(lines: string[]): PdfLayout {
  const rows: PdfRow[] = [];
  let heading = '';
  let table: PdfRow['tableColumns'];
  let tables = 0;
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split('\t').map(p => p.trim());
    const y = 740 - i * 16;
    const cells = parts.map((text, idx) => ({ text, x: 40 + idx * 170, y, width: Math.max(40, text.length * 5), height: 12 }));
    const row: PdfRow = {
      page: 1,
      text: parts.join('\t'),
      cells,
      box: { x: 40, y, width: parts.length * 170, height: 12 },
      method: parts.length > 1 ? 'table' : 'row',
    };
    const header = columnsFromHeader(row);
    if (header) {
      table = header;
      tables++;
    } else if (parts.length === 1 && parts[0].length < 80 && !/\d\s*%/.test(parts[0])) {
      heading = parts[0];
      table = undefined;
    }
    row.heading = heading;
    if (table && parts.length > 1) {
      row.tableColumns = table;
      row.method = 'table';
    }
    rows.push(row);
  }
  return { text: rows.map(r => r.text).join('\n'), rows, pages: 1, tables, milliseconds: 1 };
}

function interpretLines(filename: string, lines: string[], start = '2026-09-01', end = '2026-12-22') {
  return interpretSyllabus(makeLayout(lines), makeState(start, end), { filename, pdfBase64: '' });
}

test('Ontario multi-university course codes normalize and reconcile cleanly across institutions', () => {
  // Guelph asterisk separator and section suffix
  const guelph = parseCourseCode('PSYC*2330*01');
  assert.equal(guelph?.displayCode, 'PSYC 2330');
  assert.equal(guelph?.sectionSuffix, '01');

  // UofT campus/session suffixes
  const uoft1 = parseCourseCode('CSC308H1 F');
  const uoft2 = parseCourseCode('CSC308H1F');
  assert.equal(uoft1?.displayCode, 'CSC 308H1');
  assert.equal(uoft2?.displayCode, 'CSC 308H1');
  assert.equal(resolveCourseIdentity({ code: 'CSC308H1 F' }, { code: 'CSC308H1F' }).matched, true);

  // York faculty prefix
  const york = parseCourseCode('AP/ADMS4910');
  assert.equal(york?.displayCode, 'ADMS 4910');

  // Brock, Laurier, Redeemer, Trent, Ontario Tech, Windsor
  assert.equal(parseCourseCode('COSC 2P03')?.displayCode, 'COSC 2P03');
  assert.equal(parseCourseCode('CP104')?.displayCode, 'CP 104');
  assert.equal(parseCourseCode('BUS-121')?.displayCode, 'BUS 121');
  assert.equal(parseCourseCode('BIOL 1020H')?.displayCode, 'BIOL 1020H');
  assert.equal(parseCourseCode('CSCI 1060U')?.displayCode, 'CSCI 1060U');
  assert.equal(parseCourseCode('Comp-3150-1')?.displayCode, 'COMP 3150');
});

test('UofT syllabus layout: Percent header, tab cover table, H1F code, and LEC0101 guard', async () => {
  const lines = [
    'Faculty of Arts and Science - Computer Science',
    'CSC308H1 F',
    'Software Design Studio',
    'Fall 2026 Syllabus',
    'Course Meetings',
    'Section\tDay & Time\tLocation',
    'LEC0101\tTuesday, 1:00 PM - 3:00 PM\tBA 1180',
    'Marking Scheme',
    'Assessment\tPercent\tDetails\tDue Date',
    'Project Plan\t15%\tInitial plan\t2026-09-25',
    'Midterm Exam\t35%\tIn person\t2026-10-20',
    'Final Project\t50%\tFinal demo\t2026-12-01',
  ];
  const draft = interpretLines('CSC308H1F-Fall2026.pdf', lines);
  assert.equal(draft.courseCode, 'CSC 308H1');
  assert.equal(draft.courseName, 'Software Design Studio');
  assert.equal(draft.details?.term, 'Fall 2026');
  const weights = draft.assessments.map(a => a.weightPercent);
  assert.deepEqual(weights, [15, 35, 50]);
  assert.equal(draft.assessments[0].dueDate, '2026-09-25');

  // Also verify full importSyllabus wrapper on plain text
  const wrapped = await importSyllabus(
    { filename: 'CSC308H1F-Fall2026.txt', pdfBase64: Buffer.from(lines.join('\n'), 'utf8').toString('base64') },
    makeState(),
  );
  assert.ok(wrapped.draft);
  assert.equal(wrapped.draft.courseCode, 'CSC 308H1');
});

test('Guelph syllabus layout: asterisk code, term-code filename guard, Contribution header, and parenthetical per-item weight', () => {
  const draft = interpretLines('F26 2330-01 Instructor Course Outline.pdf', [
    'PSYC*2330*01, Course Outline: Fall 2026',
    'General Information',
    'Course Title: PSYC*2330*01 Principles of Learning',
    'Course Assessments:',
    'Assignment or Test\tDate\tContribution to Final Mark (%)',
    'Midterm 1\tOct 29\t30%',
    'Written Assignment\tNov 21\t20%',
    '10 Weekly Quizzes\tThroughout the semester\t20% (Each quiz is worth 2.5%, lowest 2 dropped)',
    'Final Exam\tDec 10\t30%',
  ]);
  assert.equal(draft.courseCode, 'PSYC 2330');
  assert.equal(draft.courseCodeOptions, undefined);
  assert.equal(draft.courseName, 'Principles of Learning');
  assert.equal(draft.details?.term, 'Fall 2026');
  const totalW = draft.assessments.reduce((s, a) => s + (a.weightPercent ?? 0), 0);
  assert.equal(totalW, 100);
});

test('York syllabus layout: faculty prefix, Course Outline label, Winter of 2026/27 term, and unweighted Midterm merge', () => {
  const draft = interpretLines('W27-ECON-2500M-Outline.pdf', [
    'Faculty of Liberal Arts and Professional Studies',
    'Course Outline: AP/ECON 2500 3.0, Section M - Applied Statistics',
    'Winter of 2026/27',
    'Course Evaluation',
    'Assessment\tWeight',
    'Assignments\t25%',
    'Midterm Exam\t35%',
    'Final Exam\t40%',
    'Schedule',
    'Midterm – February 11, 2027',
  ], '2027-01-05', '2027-04-30');
  assert.equal(draft.courseCode, 'ECON 2500');
  assert.equal(draft.details?.term, 'Winter 2027');
  const midterms = draft.assessments.filter(a => /midterm/i.test(a.title));
  assert.equal(midterms.length, 1);
  assert.equal(midterms[0].weightPercent, 35);
  assert.equal(midterms[0].dueDate, '2027-02-11');
});

test('TMU & McMaster layouts: (F2026) term, Final Grade 100% exclusion, 24/7 crisis line non-date, weekday period date', () => {
  const tmu = interpretLines('ITM618_F26W27.pdf', [
    'Course Outline (F2026)',
    'ITM618: Business Analytics',
    'Evaluation',
    'Evaluation Component\tDue Date\tPercentage of Final Grade',
    'Assignment #1\tOct 15, 2026\t20%',
    'Midterm Exam\tNov 5, 2026\t35%',
    'Final Exam\tTBA\t45%',
    'Final Grade\t\t100%',
    'Support Resources',
    'Good2Talk: 24/7 confidential support line for postsecondary students.',
  ]);
  assert.equal(tmu.courseCode, 'ITM 618');
  assert.equal(tmu.courseName, 'Business Analytics');
  assert.equal(tmu.details?.term, 'Fall 2026');
  assert.equal(tmu.assessments.some(a => /final grade/i.test(a.title)), false);
  assert.equal(tmu.assessments.reduce((s, a) => s + (a.weightPercent ?? 0), 0), 100);
  assert.equal(tmu.assessments.some(a => a.dueDate === '2026-07-24'), false);

  const mac = interpretLines('ELECENG-4BF4-W2026.pdf', [
    'ELEC ENG 4BF4',
    'Section/s: C01',
    'Academic Year: 2025/26',
    'Term: Winter',
    'ELEC ENG 4BF4',
    'Advanced Medical Imaging',
    'Course Evaluation',
    'Assessment\tWeight',
    'Assignment #1 (due Sunday. Feb. 8 , 2026 at 11:59pm)\t40%',
    'Final Exam\t60%',
  ], '2026-01-05', '2026-04-30');
  assert.equal(mac.courseCode, 'ELEC ENG 4BF4');
  assert.equal(mac.courseName, 'Advanced Medical Imaging');
  assert.equal(mac.details?.term, 'Winter 2026');
  assert.equal(mac.assessments.find(a => /assignment #1/i.test(a.title))?.dueDate, '2026-02-08');
});
