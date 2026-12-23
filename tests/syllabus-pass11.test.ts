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

test('opt-in date-first test lists keep the dates paired across a PDF line break', async () => {
  const preview = (lead: string, enabled: boolean, continuation = '(Test 1), Oct 19 (Test 2) and Nov 16 (Test 3).') =>
    importSyllabus({filename:'MATH 226.pdf', pdfBase64:positionedPdf([
      {text:'MATH 226 - Applied Statistics', y:740}, {text:'Fall 2026', y:720},
      {text:'Course Format', y:694},
      {text:lead, x:68, y:673},
      {text:continuation, x:68, y:660},
      {text:'Assessment', y:628},
      {text:'Component', x:58, y:610}, {text:'Weight', x:390, y:610},
      {text:'Test 1', x:58, y:589}, {text:'20%', x:390, y:589},
      {text:'Test 2', x:58, y:571}, {text:'30%', x:390, y:571},
      {text:'Test 3', x:58, y:553}, {text:'50%', x:390, y:553},
    ])}, workspace(), false, enabled);
  const lead = 'Tests will be held on the following dates: Sep 21';
  const standard = await preview(lead, false);
  const staged = await preview(lead, true);
  assert.match(staged.importerVersion!, /\+date-first-tests\.1$/);
  assert.notDeepEqual(standard.draft!.assessments, staged.draft!.assessments);
  const tests = staged.draft!.assessments.filter(item => /^Test \d$/.test(item.title));
  assert.deepEqual(tests.map(item => [item.title, item.dueDate, item.weightPercent]), [
    ['Test 1', '2026-09-21', 20], ['Test 2', '2026-10-19', 30], ['Test 3', '2026-11-16', 50],
  ]);
  assert.ok(tests.every(item => item.evidence?.some(row => row.text === lead) &&
    item.evidence.some(row => row.text.includes('Nov 16 (Test 3)'))));
  for (const unsupported of ['Practice tests will be held on the following dates: Sep 21',
    'Tests open on the following dates: Sep 21']) {
    const baseline = await preview(unsupported, false);
    const challenger = await preview(unsupported, true);
    assert.deepEqual(challenger.draft, baseline.draft);
  }
  const ambiguous = '(Test 1), Oct 19 (Test 1) and Nov 16 (Test 3).';
  assert.deepEqual((await preview(lead, true, ambiguous)).draft, (await preview(lead, false, ambiguous)).draft);
});

test('opt-in assessment windows separate opening dates from deadlines in a staggered PDF table', async () => {
  const input = { filename: 'syllabus.pdf', pdfBase64: positionedPdf([
    {text:'STAT 330 - Sampling', y:740}, {text:'Fall 2026', y:720},
    {text:'Quiz Schedule', y:695},
    {text:'Release Date', x:300, y:675}, {text:'Due Date', x:440, y:675},
    {text:'Quiz', x:52, y:668}, {text:'Topic', x:140, y:668},
    {text:'Quiz 1', x:52, y:650}, {text:'Sampling', x:140, y:650}, {text:'Sep 13', x:300, y:650}, {text:'Sep 20', x:440, y:650},
    {text:'Quiz 2', x:52, y:630}, {text:'Normal models', x:140, y:630}, {text:'Sep 21', x:300, y:630}, {text:'Sep 28', x:440, y:630},
    {text:'Oct 14', x:440, y:612},
    {text:'Quiz 3', x:52, y:606}, {text:'Estimation', x:140, y:606}, {text:'Oct 6', x:300, y:606},
    {text:'Quiz 4', x:52, y:586}, {text:'Inference', x:140, y:586}, {text:'Oct 16', x:300, y:586},
    {text:'Quiz 5', x:52, y:566}, {text:'Regression', x:140, y:566}, {text:'Oct 30', x:300, y:566}, {text:'TBD', x:440, y:566},
  ]) };
  const champion = await importSyllabus(input, workspace(), false);
  const candidate = await importSyllabus(input, workspace(), true);
  const draft = candidate.draft!;
  assert.notEqual(champion.importerVersion, candidate.importerVersion);
  assert.equal(champion.draft?.assessments.some(item => item.releaseDate), false);
  assert.deepEqual(draft.assessments.map(({title, releaseDate, dueDate}) => [title, releaseDate, dueDate]), [
    ['Quiz 1', '2026-09-13', '2026-09-20'],
    ['Quiz 2', '2026-09-21', '2026-09-28'],
    ['Quiz 3', '2026-10-06', '2026-10-14'],
    ['Quiz 4', '2026-10-16', null],
    ['Quiz 5', '2026-10-30', null],
  ]);
  assert.equal(draft.assessments[4].deadlineStatus, 'unannounced');
  assert.ok(draft.assessments[2].evidence?.some(source => source.text === 'Oct 14'));
  assert.ok(draft.assessments[2].evidence?.some(source => /Release Date\s+Due Date/.test(source.text)));
  assert.ok(draft.assessments.every(item => item.weightPercent === null));
  assert.ok(syllabusDraftSchema.safeParse(draft).success);
});

test('an unsupported assessment window falls back to the champion draft', async () => {
  const input = { filename: 'syllabus.pdf', pdfBase64: positionedPdf([
    {text:'STAT 330 - Sampling', y:740}, {text:'Fall 2026', y:720},
    {text:'Release Date', x:300, y:690}, {text:'Due Date', x:440, y:690},
    {text:'Quiz 1', x:52, y:670}, {text:'Sep 13', x:300, y:670}, {text:'Sep 20', x:440, y:670},
    {text:'Quiz 2', x:52, y:650}, {text:'Oct 19', x:300, y:650}, {text:'Oct 10', x:440, y:650},
  ]) };
  const champion = await importSyllabus(input, workspace(), false);
  const candidate = await importSyllabus(input, workspace(), true);
  assert.deepEqual(candidate.draft, champion.draft);
});

test('separate grading and schedule columns link numbered tests across a page break without dating lecture topics', async () => {
  const pdfBase64 = positionedPdfPages([
    {lines: [
      {text:'MATH 321 - Numerical Methods', y:740}, {text:'Fall 2026', y:720},
      {text:'COURSE SCHEDULE', y:670},
      {text:'Week', x:45, y:645}, {text:'Due Date', x:120, y:645}, {text:'Topics / Assignments', x:260, y:645},
      {text:'1', x:45, y:625}, {text:'Sep 8', x:120, y:625}, {text:'Final Report', x:260, y:625},
      {text:'2', x:45, y:605}, {text:'Sep 15', x:120, y:605}, {text:'Test 1', x:260, y:605},
    ]},
    {lines: [
      {text:'5', x:45, y:740}, {text:'Oct 6', x:120, y:740}, {text:'Test 2', x:260, y:740},
      {text:'Grading Scheme', y:680}, {text:'%', x:420, y:655},
      {text:'Test 1', x:48, y:635}, {text:'25', x:420, y:635},
      {text:'Test 2', x:48, y:615}, {text:'25', x:420, y:615},
      {text:'Final Report', x:48, y:595}, {text:'50', x:420, y:595},
      {text:'Total', x:48, y:575}, {text:'100', x:420, y:575},
    ]},
  ]);
  const draft = (await importSyllabus({filename:'methods.pdf', pdfBase64}, workspace())).draft!;
  assert.deepEqual(draft.assessments.map(({title, weightPercent, dueDate}) => [title, weightPercent, dueDate]), [
    ['Test 1', 25, '2026-09-15'], ['Test 2', 25, '2026-10-06'], ['Final Report', 50, null],
  ]);
  assert.ok(draft.assessments[1].evidence?.some(source => /Oct 6/.test(source.text)));
  assert.ok(draft.assessments[1].evidence?.some(source => /Test 2\s+25/.test(source.text)));
});

test('a teaching week can identify an in-class test while assignment deadlines stay open', async () => {
  const pdfBase64 = positionedPdf([
    {text:'MATH 321 - Numerical Methods', y:740}, {text:'Fall 2026', y:720},
    {text:'Grading Scheme', y:690}, {text:'%', x:420, y:670},
    {text:'Test 1', x:48, y:650}, {text:'40', x:420, y:650},
    {text:'Assignment 1', x:48, y:630}, {text:'60', x:420, y:630},
    {text:'Total', x:48, y:610}, {text:'100', x:420, y:610},
    {text:'COURSE SCHEDULE', y:580},
    {text:'Week', x:45, y:555}, {text:'Lecture topics', x:150, y:555}, {text:'Assessment', x:340, y:555},
    {text:'1. Sep 8', x:45, y:535}, {text:'Interpolation', x:150, y:535}, {text:'Assignment 1', x:340, y:535},
    {text:'2. Sep 15', x:45, y:515}, {text:'Curve fitting', x:150, y:515}, {text:'Test 1', x:340, y:515},
  ]);
  const draft = (await importSyllabus({filename:'methods.pdf', pdfBase64}, workspace())).draft!;
  const testItem = draft.assessments.find(item => item.title === 'Test 1');
  const assignment = draft.assessments.find(item => item.title === 'Assignment 1');
  assert.equal(testItem?.dueDate, '2026-09-15');
  assert.equal(assignment?.dueDate, null);
  assert.equal(assignment?.weightPercent, 60);
});

test('a named breakdown attaches project shares and deadlines without treating a course week as a calendar date', async () => {
  const pdfBase64 = positionedPdf([
    {text:'DES 310 - Design Methods', y:740}, {text:'Fall 2026', y:720}, {text:'Assessment', y:675},
    {text:'- Project 60% (composed of the elements below)', x:50, y:650},
    {text:'o Project proposal (25%) [Due Oct 5]', x:78, y:630},
    {text:'o Final report (75%) [Due week 11]', x:78, y:610},
  ]);
  const draft = (await importSyllabus({filename:'design.pdf', pdfBase64}, workspace())).draft!;
  const named = (title: string) => draft.assessments.find(item => item.title === title);
  assert.equal(named('Project')?.weightPercent, 60);
  assert.equal(named('Project')?.aggregate, true);
  assert.deepEqual(draft.assessments.filter(item => item.parentTitle === 'Project').map(({title, weightPercent, dueDate}) =>
    [title, weightPercent, dueDate]).sort(), [
    ['Final report', 45, null], ['Project proposal', 15, '2026-10-05'],
  ]);
});

test('explicit quiz weights follow numbered and ordinal references while conflicting dates stay open', async () => {
  const draft = (await textImport('workshop.txt', [
    'STAT 330 - Sampling', 'Fall 2026', 'Grading',
    'Quizzes: 2 x 10%', 'Course Schedule',
    'The first quiz will take place Oct 6', 'The second quiz will take place Nov 3',
    'Nov 5: Quiz 2',
  ].join('\n'))).draft!;
  const quizzes = draft.assessments.filter(item => item.parentTitle === 'Quizzes').sort((a, b) => a.title.localeCompare(b.title));
  assert.deepEqual(quizzes.map(({title, weightPercent, dueDate}) => [title, weightPercent, dueDate]), [
    ['Quiz 1', 10, '2026-10-06'], ['Quiz 2', 10, null],
  ]);
  assert.equal(quizzes[1].deadlineStatus, 'conflicting');
  assert.deepEqual(quizzes[1].dateOptions?.sort(), ['2026-11-03', '2026-11-05']);
});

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

test('standalone PDF deadlines use only the uniquely named assessment description', async () => {
  const pdfBase64 = positionedPdf([
    { text: 'HIST 304 - Research Methods', y: 740 }, { text: 'Fall 2026', y: 720 },
    { text: 'Course Requirements', y: 690 },
    { text: 'Primary Source Report (30%): Analyze an archival object.', y: 670 },
    { text: 'Continue the analysis using the assigned framework.', y: 656 },
    { text: 'DUE Friday October 9 at noon.', y: 642 },
    { text: 'Field Journal (20%): Document your observations.', y: 613 },
    { text: 'Use a consistent format for your notes.', y: 599 },
    { text: 'Include the location of each original.', y: 585 },
    { text: 'Due to a room change, classes resume October 16.', y: 571 },
    { text: 'Research Portfolio (30%): Assemble the portfolio.', y: 495 },
    { text: 'Select examples from all three activities.', y: 481 },
    { text: 'Add a short reflection for each example.', y: 467 },
    { text: 'Due October 23 if the optional presentation is cancelled.', y: 453 },
    { text: 'Archive Project (20%): Propose a collection.', y: 375 },
    { text: 'Available October 30.', y: 361 },
    { text: 'Course Schedule', y: 332 },
    { text: 'Week', y: 310 }, { text: 'Topic', x: 180, y: 310 }, { text: 'Assignment', x: 400, y: 310 },
    { text: 'November 6', y: 294 }, { text: 'Archives', x: 180, y: 294 }, { text: 'Archive Project', x: 400, y: 294 },
    { text: 'Evaluation', y: 259 },
    { text: 'Component', y: 237 }, { text: 'Weight', x: 400, y: 237 },
    { text: 'Primary Source Report', y: 220 }, { text: '30%', x: 400, y: 220 },
    { text: 'Field Journal', y: 203 }, { text: '20%', x: 400, y: 203 },
    { text: 'Research Portfolio', y: 186 }, { text: '30%', x: 400, y: 186 },
    { text: 'Archive Project', y: 169 }, { text: '20%', x: 400, y: 169 },
  ]);
  const input = { filename: 'HIST 304.pdf', pdfBase64 };
  const baseline = await importSyllabus(input, workspace(), false, false, false);
  const staged = await importSyllabus(input, workspace(), false, false, true);
  assert.equal(staged.importerVersion, `${baseline.importerVersion}+prose-deadlines.1`);
  const find = (draft: NonNullable<typeof staged.draft>, title: string) => draft.assessments.find(row => row.title === title);
  assert.equal(find(baseline.draft!, 'Primary Source Report')?.dueDate, null);
  const report = find(staged.draft!, 'Primary Source Report');
  assert.equal(report?.dueDate, '2026-10-09');
  assert.equal(report?.weightPercent, 30);
  assert.ok(report.evidence?.some(row => row.text.startsWith('DUE Friday October 9')));
  for (const title of ['Field Journal', 'Research Portfolio', 'Archive Project']) {
    const baselineItem = find(baseline.draft!, title);
    assert.ok(baselineItem, `Expected the grading table to supply ${title}`);
    assert.equal(baselineItem.dueDate, null, title);
    assert.deepEqual(find(staged.draft!, title), baselineItem);
  }
});
