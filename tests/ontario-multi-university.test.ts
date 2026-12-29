import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeed } from '../server/core/seed';
import { columnsFromHeader, type PdfLayout, type PdfRow } from '../server/features/academic/pdfLayout';
import { importSyllabus } from '../server/features/academic/syllabus';
import { syllabusDates } from '../server/features/academic/syllabusDates';
import { interpretSyllabus } from '../server/features/academic/syllabusInterpreter';
import { parseCourseCode, resolveCourseIdentity } from '../shared/courseIdentity';
import { positionedPdf, positionedPdfPages } from './pdf-fixture';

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

test('named month shorthand preserves the day and requires a matching short year', () => {
  const state = makeState('2027-01-04', '2027-04-26');
  assert.deepEqual(syllabusDates('Tue. Mar 9/27', 'Winter 2027', state).dates, ['2027-03-09']);
  assert.deepEqual(syllabusDates('Wed. Mar 9/27', 'Winter 2027', state).options, ['2027-03-09']);
  assert.deepEqual(syllabusDates('Mar 9/10', 'Winter 2027', state).dates, []);
  assert.deepEqual(syllabusDates('Mar 9/27', null, state).dates, []);
  assert.deepEqual(syllabusDates('Feb.29', 'Winter 2028', makeState('2028-01-04', '2028-04-26')).dates, ['2028-02-29']);
  assert.deepEqual(syllabusDates('3/9/27', 'Winter 2027', state).options.sort(), ['2027-03-09', '2027-09-03']);
});

test('numbered quiz windows separate opening, closing and covered lecture dates', async () => {
  const pdfBase64 = positionedPdf([
    { text: 'Course code: PSYC 2300', y: 740 }, { text: 'Learning Science', y: 720 },
    { text: 'Fall 2026 Course Outline', y: 701 },
    { text: 'Weekly Quiz Schedule', y: 660 },
    { text: 'Quiz', x: 50, y: 638 }, { text: 'Covered', x: 115, y: 638 },
    { text: 'Open', x: 390, y: 638 }, { text: 'Closes', x: 491, y: 638 },
    { text: '1', x: 68, y: 620 }, { text: 'Lecture 1: Sept. 9', x: 115, y: 620 },
    { text: 'Sept. 11', x: 390, y: 620 }, { text: 'Sept. 13', x: 491, y: 620 },
    { text: '2', x: 68, y: 602 }, { text: 'Lecture 2: Sept. 16', x: 115, y: 602 },
    { text: 'Sept. 18', x: 390, y: 602 }, { text: 'Sept. 20', x: 491, y: 602 },
    { text: 'Lecture 3: Sept. 23', x: 115, y: 584 },
    { text: '3', x: 68, y: 567 }, { text: 'Sept. 25', x: 390, y: 567 },
    { text: 'Sept. 27', x: 491, y: 567 },
    { text: 'Course Policies', y: 524 }, { text: 'Drop date is Oct. 1', y: 506 },
  ]);
  const { draft } = await importSyllabus({ filename: 'PSYC2300-Fall2026.pdf', pdfBase64 }, makeState());
  assert.ok(draft);
  const quizzes = draft.assessments.filter(row => /^Quiz \d/.test(row.title));
  assert.deepEqual(quizzes.map(row => [row.title, row.releaseDate, row.dueDate, row.weightPercent]), [
    ['Quiz 1', '2026-09-11', '2026-09-13', null],
    ['Quiz 2', '2026-09-18', '2026-09-20', null],
    ['Quiz 3', '2026-09-25', '2026-09-27', null],
  ]);
  assert.ok(quizzes.every(row => row.evidence?.some(entry => entry.text.includes('Closes'))));
});

test('a weighted assessment table can use a bare Date heading without treating lecture dates as deadlines', () => {
  const draft = interpretLines('PSYC2300-Fall2026.pdf', [
    'Course code: PSYC 2300', 'Learning Science', 'Fall 2026 Course Outline',
    'Grading Scheme', 'Assignment or Test\tDate\tWeight',
    'Written Assignment\tNov 12\t30%', 'Midterm\tOct 7\t30%', 'Final Exam\tTBA\t40%',
    'Lecture Schedule', 'Date\tTopic\tAssignments', 'Oct 21\tMemory\tWritten Assignment',
  ]);
  const assignment = draft.assessments.find(row => row.title === 'Written Assignment');
  assert.equal(assignment?.weightPercent, 30);
  assert.equal(assignment?.dueDate, '2026-11-12');
  assert.equal(draft.assessments.find(row => row.title === 'Midterm')?.dueDate, '2026-10-07');
});

test('a grading table with % of Course Grade and a bare Date column extracts exact test dates', () => {
  const draft = interpretLines('ECON1000-Winter2027.pdf', [
    'Course code: ECON 1000', 'Introductory Economics', 'Winter 2027 Course Outline',
    'EVALUATION', 'Task\t% of Course Grade\tDate\tNotes',
    'Lecture Modules\t10%\t12 throughout course\tBest 10 of 12',
    'Test 1\t20%\tSun February 7, 2027\tChs 1-4',
    'Test 2\t20%\tSun March 14, 2027\tChs 5-8',
    'Final Exam\t50%\tTBA\tComprehensive',
    'Totals\t100%\t\t',
    '*Test 1 Sunday, February 7, 2027, 10:00 - 11:00 AM, Location: TBA',
  ], '2027-01-04', '2027-04-30');
  assert.equal(draft.assessments.find(row => row.title === 'Lecture Modules')?.aggregate, true);
  assert.equal(draft.assessments.find(row => row.title === 'Test 1')?.dueDate, '2027-02-07');
  assert.equal(draft.assessments.find(row => row.title === 'Test 2')?.dueDate, '2027-03-14');
  assert.equal(draft.assessments.find(row => row.title === 'Final Exam')?.deadlineStatus, 'unannounced');
  assert.equal(draft.assessments.some(row => /^Totals$/i.test(row.title) || /Sunday/i.test(row.title)), false);
});

test('a weighted item can receive independently stated release and due dates across a PDF page break', async () => {
  const pdfBase64 = positionedPdfPages([{ lines: [
    { text: 'Course code: DESN 2400', y: 740 }, { text: 'Design Studio', y: 720 },
    { text: 'Fall 2026 Course Outline', y: 700 }, { text: 'Grading Scheme', y: 122 },
    { text: 'Assignment 1 @ 35%', y: 67 },
  ] }, { lines: [
    { text: 'Handed out September 9, due September 23', y: 731 },
    { text: 'Assignment 2 @ 35%', y: 706 },
    { text: 'Lecture takes place on October 2, due October 7', y: 689 },
    { text: 'Assignment 3 @ 30%', y: 664 },
    { text: 'Handed out November 28, due November 24', y: 647 },
  ] }]);
  const { draft } = await importSyllabus({ filename: 'DESN2400-Fall2026.pdf', pdfBase64 }, makeState());
  assert.ok(draft);
  const [first, second, reversed] = [1, 2, 3].map(n => draft.assessments.find(row => row.title === `Assignment ${n}`));
  assert.deepEqual([first?.title, first?.weightPercent, first?.releaseDate, first?.dueDate], ['Assignment 1', 35, '2026-09-09', '2026-09-23']);
  assert.deepEqual(new Set(first?.evidence?.map(entry => entry.page)), new Set([1, 2]));
  assert.deepEqual([second?.releaseDate, second?.dueDate], [undefined, '2026-10-07']);
  assert.equal(reversed?.releaseDate, undefined);
});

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
