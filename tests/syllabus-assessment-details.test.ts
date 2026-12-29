import test from 'node:test';
import assert from 'node:assert/strict';
import { importSyllabus } from '../server/features/academic/syllabus';
import { syllabusDraftSchema } from '../server/features/academic/academicSchema';
import { createSeed } from '../server/core/seed';
import { applyResolution, assessmentEvidence, resolutionTasks } from '../shared/syllabusResolution';
import type { DraftActivity } from '../shared/types';
import { positionedPdfPages } from './pdf-fixture';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';

const semester = {id:'test', label:'Fall 2026', start:'2026-09-01', end:'2026-12-22'};
const state = {...createSeed(), semester};
const input = {filename:'Outline.pdf', pdfBase64:positionedPdfPages([
  {lines:[
    {text:'HIST 310 - Archives and Society'}, {text:'Fall 2026'},
    {text:'Evaluation'}, {text:'- Exploring the Archives Library Assignment: 20%'},
    {text:'- Source Analysis Exercise: 20%'}, {text:'- Field Notes Assignment: 20%'},
    {text:'- Final Exam: 40%'},
  ]},
  {lines:[
    {text:'EXPLORING THE ARCHIVES ASSIGNMENT: 20% (Due 19 October)', y:700},
    {text:'In this assignment, you will compare two collections.', y:686},
    {text:'Source Analysis Exercise is due in your tutorial, week of October 26.', y:652},
    {text:'Field Notes Assignment is due during your lab session.', y:620},
    {text:'Final Exam', y:585},
    {text:'The final is scheduled by the Registrar during the examination period.', y:570},
  ]},
])};

test('a corroborated title variation links the date and prioritizes the detailed passage', async () => {
  const {draft} = await importSyllabus(input, state, true, false, true, true, true);
  const items = draft!.assessments.filter(row => /exploring the archives/i.test(row.title));
  assert.equal(items.length, 1);
  assert.equal(items[0].dueDate, '2026-10-19');
  assert.equal(items[0].weightPercent, 20);
  assert.equal(assessmentEvidence(items[0])[0].page, 2);
  assert.ok(items[0].evidence?.some(entry => entry.page === 1 && /Library Assignment/.test(entry.text)));
});

test('deferred exam and section-relative dates stay open, with a unique confirmed tutorial as an optional choice', async () => {
  const {draft} = await importSyllabus(input, state, true, false, true, true, true);
  const result = syllabusDraftSchema.parse(draft);
  const idx = result.assessments.findIndex(row => row.title === 'Source Analysis Exercise');
  const tutorial = result.assessments[idx];
  assert.equal(tutorial.dueDate, null);
  assert.equal(tutorial.relativeDeadline?.meeting, 'tutorial');
  assert.equal(tutorial.relativeDeadline?.weekOf, '2026-10-26');
  assert.equal(result.assessments.find(row => row.title === 'Field Notes Assignment')?.relativeDeadline?.meeting, 'lab');
  assert.equal(result.assessments.find(row => row.title === 'Final Exam')?.deadlineStatus, 'unannounced');
  assert.equal(resolutionTasks(draft!, semester).filter(task => task.field === 'date').length, 0);
  const meeting: DraftActivity = {
    title:'Tutorial', kind:'tutorial', confirmed:true, optional:false,
    schedule:{startDate:semester.start, endDate:semester.end, weekdays:[3], startTime:'12:00', endTime:'13:00'},
  };
  const dateTask = resolutionTasks(draft!, semester, [], false, [meeting]).find(task => task.field === 'date');
  assert.equal(dateTask?.required, false);
  assert.equal(dateTask?.id, `date:${idx}`);
  assert.equal(dateTask?.candidates[0]?.value, '2026-10-28');
  const applied = applyResolution(draft!, semester, dateTask!.id, {kind:'candidate',value:'2026-10-28'}, [], [meeting]);
  assert.equal(applied.assessments[idx].dueDate, '2026-10-28');
  assert.equal(applied.assessments[idx].relativeDeadline, undefined);
  const cancelled = {...meeting, exceptions:[{date:'2026-10-28',patch:{cancelled:true}}]};
  const twoSections = {...meeting, schedule:{...meeting.schedule!, weekdays:[4]}};
  for (const meetings of [[cancelled], [meeting, twoSections], [{...meeting, confirmed:false}]]) {
    assert.equal(resolutionTasks(draft!, semester, [], false, meetings).some(task => task.field === 'date'), false);
  }
});

test('similar titles for different milestones and sections stay distinct', async () => {
  const input = {filename:'Outline.pdf', pdfBase64:positionedPdfPages([
    {lines:[
      {text:'ENGL 220 - Literary Studies'}, {text:'Fall 2026'}, {text:'Evaluation'},
      {text:'Comparative Archive Essay Draft: 25%'}, {text:'Comparative Archive Essay: 25%'},
      {text:'Case Review Assignment 1: 25%'}, {text:'Case Review Assignment 2: 25%'},
    ]},
    {lines:[
      {text:'COMPARATIVE ARCHIVE ESSAY: 25% (Due November 20)'}, {text:'Compare two historical records.'},
      {text:'CASE REVIEW ASSIGNMENT 2: 25% (Due October 13)'}, {text:'Submit to the course site.'},
    ]},
  ])};
  const {draft} = await importSyllabus(input, state, true, false, true, true, true);
  assert.equal(draft!.assessments.find(row => /essay draft/i.test(row.title))?.dueDate, null);
  assert.equal(draft!.assessments.find(row => /assignment 1/i.test(row.title))?.dueDate, null);
  assert.equal(draft!.assessments.find(row => /assignment 2/i.test(row.title))?.dueDate, '2026-10-13');
});

test('a numbered tutorial week uses a labeled week-start column, with unrelated schedule dates left alone', async () => {
  const input = {filename:'Outline.pdf', pdfBase64:positionedPdfPages([
    {lines:[
      {text:'GEOG 312 - Community Mapping'}, {text:'Fall 2026'}, {text:'Evaluation'},
      {text:'Map Analysis Assignment: 55%'}, {text:'Field Notes Assignment: 45%'},
      {text:'Map Analysis Assignment is due Week 6 tutorial.'},
      {text:'Field Notes Assignment is due in your lab during Week 7.'},
    ]},
    {lines:[
      {text:'Course Schedule', y:716},
      {text:'Week', x:50, y:680}, {text:'Week of', x:140, y:680}, {text:'Topic', x:275, y:680},
      {text:'6', x:50, y:660}, {text:'October 5', x:140, y:660}, {text:'Field research', x:275, y:660},
      {text:'Course policies', y:613},
      {text:'7', x:50, y:590}, {text:'October 12', x:140, y:590}, {text:'Office consultation', x:275, y:590},
    ]},
  ])};
  const {draft} = await importSyllabus(input, state, true, false, true, true, true);
  const tutorial = draft!.assessments.find(row => row.title === 'Map Analysis Assignment');
  const lab = draft!.assessments.find(row => row.title === 'Field Notes Assignment');
  assert.equal(tutorial?.dueDate, null);
  assert.equal(tutorial?.relativeDeadline?.weekNumber, 6);
  assert.equal(tutorial?.relativeDeadline?.weekOf, '2026-10-05');
  assert.equal(lab?.dueDate, null);
  assert.equal(lab?.relativeDeadline?.weekNumber, 7);
  assert.equal(lab?.relativeDeadline?.weekOf, undefined);
});

test('marked PDF headings and adjacent tagged table cells supply distinct layout structure', async () => {
  const content = [
    '/H2 <</MCID 0>> BDC BT /F1 12 Tf 50 700 Td (Work you will submit) Tj ET EMC',
    '/TH <</MCID 1>> BDC BT /F1 11 Tf 50 672 Td (Assessment) Tj ET EMC',
    '/TH <</MCID 2>> BDC BT /F1 11 Tf 109 672 Td (Weight) Tj ET EMC',
    '/TD <</MCID 3>> BDC BT /F1 11 Tf 50 650 Td (Portfolio) Tj ET EMC',
    '/TD <</MCID 4>> BDC BT /F1 11 Tf 109 650 Td (100%) Tj ET EMC',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /MarkInfo <</Marked true>> /StructTreeRoot 6 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources <</Font <</F1 5 0 R>>>> /Contents 4 0 R /StructParents 0 >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /StructTreeRoot /K [8 0 R 9 0 R] /ParentTree 7 0 R >>',
    '<< /Nums [0 [8 0 R 11 0 R 12 0 R 14 0 R 15 0 R]] >>',
    '<< /Type /StructElem /S /H2 /P 6 0 R /Pg 3 0 R /K 0 >>',
    '<< /Type /StructElem /S /Table /P 6 0 R /Pg 3 0 R /K [10 0 R 13 0 R] >>',
    '<< /Type /StructElem /S /TR /P 9 0 R /Pg 3 0 R /K [11 0 R 12 0 R] >>',
    '<< /Type /StructElem /S /TH /P 10 0 R /Pg 3 0 R /K 1 >>',
    '<< /Type /StructElem /S /TH /P 10 0 R /Pg 3 0 R /K 2 >>',
    '<< /Type /StructElem /S /TR /P 9 0 R /Pg 3 0 R /K [14 0 R 15 0 R] >>',
    '<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 3 >>',
    '<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 4 >>',
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at.toString().padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf += `xref\n0 16\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 16 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const source = {filename:'Tagged.pdf', pdfBase64:Buffer.from(pdf).toString('base64')};
  const layout = await extractPdfLayout(source, {useStructureTags:true});
  const standard = await extractPdfLayout(source);
  assert.equal(layout.rows[2].heading, 'Work you will submit');
  assert.equal(layout.rows[2].method, 'table');
  assert.deepEqual(layout.rows[2].cells.map(cell => cell.text), ['Portfolio', '100%']);
  assert.equal(standard.rows[2].heading, '');
});

test('full-year terms, superscript exam wraps, percent-header tables, and class-meeting presentations resolve cleanly', async () => {
  // 1. Full-year 2026-2027 course resolves Winter deadline unambiguously via Fall-Winter term or stated weekday
  const fullYear = await importSyllabus({
    filename: 'ENGL-200.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'Fall-Winter 2026-2027', y: 740 },
        { text: 'ENGL 200: Canadian Fiction', y: 720 },
        { text: 'Evaluation:', y: 685 },
        { text: 'Fall Test: 30% Tuesday, October 20', y: 665 },
        { text: 'Research Essay: 40% (due on Brightspace by 12pm on Monday, March 22)', y: 645 },
        { text: 'Final Exam: 30% (scheduled exam period)', y: 625 },
      ],
    }]),
  }, state);
  assert.equal(fullYear.draft!.assessments.find(a => a.title === 'Fall Test')?.dueDate, '2026-10-20');
  assert.equal(fullYear.draft!.assessments.find(a => a.title === 'Research Essay')?.dueDate, '2027-03-22');

  // 2. Isolated superscript ordinal ("th") does not break wrapped parenthetical exam date + time
  const superscript = await importSyllabus({
    filename: 'ELEC-500.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'ELEC 500 - Circuits', y: 740 },
        { text: 'Fall 2026', y: 722 },
        { text: 'Grading:', y: 690 },
        { text: '60%', x: 60, y: 670 }, { text: 'Assignments', x: 120, y: 670 },
        { text: '20%', x: 60, y: 648 }, { text: 'Mid-Term Exam (In Person, closed book.', x: 120, y: 648 },
        { text: 'th', x: 250, y: 636, size: 7 },
        { text: 'Wed, Oct. 28', x: 190, y: 632 }, { text: '2026, 2:30pm - 4pm ).', x: 262, y: 632 },
        { text: '20%', x: 60, y: 605 }, { text: 'Final Exam', x: 120, y: 605 },
      ],
    }]),
  }, state);
  const mid = superscript.draft!.assessments.find(a => /mid-?term/i.test(a.title));
  assert.equal(mid?.dueDate, '2026-10-28');
  assert.equal(mid?.weightPercent, 20);

  // 3. Multi-column grading table with % in header and bare weights + document Class end date
  const percentHeader = await importSyllabus({
    filename: 'CS-400.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'CS 400 - Mainframe Systems', y: 740 },
        { text: 'Course Outline - 2026-2027', y: 720 },
        { text: 'Class end date', x: 70, y: 690 }, { text: '9 DEC., 2026', x: 190, y: 690 }, { text: '9 APR., 2027', x: 290, y: 690 },
        { text: 'Deliverables', x: 70, y: 640 }, { text: '%', x: 165, y: 640 }, { text: 'Submission date', x: 210, y: 640 },
        { text: 'Part One,', x: 70, y: 620 }, { text: '45', x: 165, y: 620 }, { text: 'Last day of the class', x: 210, y: 620 },
        { text: '(badge)', x: 70, y: 604 },
        { text: 'Part Two', x: 70, y: 584 }, { text: '55', x: 165, y: 584 },
        { text: '(badge)', x: 70, y: 568 },
      ],
    }]),
  }, state);
  assert.deepEqual(
    percentHeader.draft!.assessments.map(a => [a.title, a.weightPercent, a.dueDate]),
    [['Part One, (badge)', 45, '2026-12-09'], ['Part Two (badge)', 55, '2026-12-09']],
  );

  // 4. Dated weekly class schedule resolves in-class presentations & before-class deliverables without erasing concrete final paper date
  const seminar = await importSyllabus({
    filename: 'PSYC-800.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'PSYC 800 - Developmental Theory', y: 750 },
        { text: 'Fall 2026', y: 734 },
        { text: 'Course Requirements', y: 710 },
        { text: 'Theory Critique (20%): Each student will make a brief 10-minute presentation.', y: 692 },
        { text: 'Final Paper Proposal (20%): You will make a brief 5-minute presentation.', y: 676 },
        { text: 'Final Paper Outline (20%): Before class on the day that you present your proposal.', y: 660 },
        { text: 'Final Paper (40%): Submit by December 4 via portal.', y: 644 },
        { text: 'Theory Critique', x: 120, y: 622 }, { text: '20%', x: 260, y: 622 },
        { text: 'Paper Proposal', x: 120, y: 608 }, { text: '20%', x: 260, y: 608 },
        { text: 'Paper Outline', x: 120, y: 594 }, { text: '20%', x: 260, y: 594 },
        { text: 'Final Paper', x: 120, y: 580 }, { text: '40%', x: 260, y: 580 },
        { text: 'COURSE SCHEDULE', y: 550 },
        { text: 'Week', x: 55, y: 530 }, { text: 'Topic', x: 165, y: 530 }, { text: 'Assignment', x: 380, y: 530 },
        { text: '1: 9/9', x: 55, y: 514 }, { text: 'Intro', x: 130, y: 514 },
        { text: '5: 10/7', x: 55, y: 498 }, { text: 'Core theories', x: 130, y: 498 }, { text: 'Theory', x: 380, y: 498 },
        { text: 'Critique', x: 380, y: 484 },
        { text: '11: 11/18', x: 55, y: 468 }, { text: 'Paper proposals', x: 130, y: 468 }, { text: 'Paper Outline', x: 380, y: 468 },
        { text: '12/4', x: 55, y: 452 }, { text: 'Final Paper', x: 380, y: 452 },
      ],
    }]),
  }, state);
  const byTitle = (re: RegExp) => seminar.draft!.assessments.find(a => re.test(a.title));
  assert.equal(byTitle(/theory critique/i)?.dueDate, '2026-10-07');
  assert.equal(byTitle(/paper proposal/i)?.dueDate, '2026-11-18');
  assert.equal(byTitle(/paper outline/i)?.dueDate, '2026-11-18');
  assert.equal(byTitle(/^final paper$/i)?.dueDate, '2026-12-04');
  assert.equal(byTitle(/^final paper$/i)?.aggregate, false);
});

test('ongoing attendance/participation, undated final exams, parenthetical tutorial deadlines, and prose notices stay clean', async () => {
  const res = await importSyllabus({
    filename: 'SOC-2A03-Fall2026.pdf',
    pdfBase64: positionedPdfPages([
      {
        lines: [
          { text: 'SOC 2A03 - Foundations of Social Inquiry', y: 740 },
          { text: 'Fall 2026', y: 724 },
          { text: 'Assessment Breakdown', y: 696 },
          { text: '- Tutorial Attendance: 10%', y: 678 },
          { text: '- Tutorial Participation: 15%', y: 662 },
          { text: '- "Cite Specific" Footnotes Exercise (Pass/Fail): 5%', y: 646 },
          { text: '- Learning Achievements Worksheet: 10%', y: 630 },
          { text: '- Final Exam: 30%', y: 614 },
          { text: '- Term Essay: 30% (Due November 18)', y: 598 },
        ],
      },
      {
        lines: [
          { text: 'ASSESSMENT DETAILS', y: 740 },
          { text: '"CITE SPECIFIC" FOOTNOTES EXERCISE: 5% (Group work, in tutorial the week of 28 September)', y: 716 },
          { text: 'LEARNING ACHIEVEMENTS WORKSHEET: 10% (Due 7 December)', y: 688 },
          { text: 'SOC 2A03 LEARNING ACHIEVEMENTS WORKSHEET: 10%', y: 660 },
          { text: 'FINAL EXAM: 30%', y: 626 },
          { text: 'SOC 2A03 will conclude with a closed-book, in-person final exam during the exam period.', y: 610 },
        ],
      },
    ]),
  }, state);

  const draft = res.draft!;
  assert.equal(draft.assessments.find(a => /tutorial attendance/i.test(a.title))?.aggregate, true);
  assert.equal(draft.assessments.find(a => /tutorial participation/i.test(a.title))?.aggregate, true);
  assert.equal(draft.assessments.find(a => /final exam/i.test(a.title))?.deadlineStatus, 'unannounced');

  const footnotes = draft.assessments.filter(a => /cite specific/i.test(a.title));
  assert.equal(footnotes.length, 1);
  assert.equal(footnotes[0].dueDate, null);
  assert.deepEqual(footnotes[0].relativeDeadline, { meeting: 'tutorial', weekOf: '2026-09-28', weekNumber: undefined, weekText: undefined });

  const worksheets = draft.assessments.filter(a => /worksheet/i.test(a.title));
  assert.equal(worksheets.length, 1);
  assert.equal(worksheets[0].dueDate, '2026-12-07');

  // Zero required review tasks when no tutorial day is provided yet
  assert.equal(resolutionTasks(draft, semester).filter(t => t.required).length, 0);

  // When a confirmed Thursday tutorial meeting exists, the relative tutorial deadline surfaces Thu Oct 1
  const thursdayTutorial: DraftActivity = {
    title: 'Tutorial', kind: 'tutorial', confirmed: true, optional: false,
    schedule: { startDate: semester.start, endDate: semester.end, weekdays: [4], startTime: '14:30', endTime: '15:20' },
  };
  const tutorialTask = resolutionTasks(draft, semester, [], false, [thursdayTutorial]).find(t => t.field === 'date');
  assert.equal(tutorialTask?.required, false);
  assert.equal(tutorialTask?.candidates[0]?.value, '2026-10-01');
});

test('undated final exam without notice stays non-blocking and course code conflicts format clear source labels', () => {
  const draft = {
    courseCode: null,
    courseCodeOptions: [
      { value: 'HUMAN 2PS1', label: 'HUMAN 2PS1 · syllabus', evidence: [{ page: 1, text: 'Human 2PS1', method: 'row' as const }] },
      { value: 'HUMAN 2AR1', label: 'HUMAN 2AR1 · filename' },
    ],
    courseName: 'Adaptability and Resiliency',
    warnings: ['Course code evidence differs (HUMAN 2PS1, HUMAN 2AR1). Confirm the course code before saving.'],
    assessments: [
      { title: 'Final Exam', dueDate: null, weightPercent: 40, deadlineStatus: 'unknown' as const },
      { title: 'Online Discussions', dueDate: null, weightPercent: 10, deadlineStatus: 'unknown' as const },
    ],
  };

  // When HUMAN 2PS1 is already used by another course in the semester, the summary explains why and formats the filename option clearly
  const tasks = resolutionTasks(draft, semester, ['HUMAN 2PS1']);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].field, 'courseCode');
  assert.match(tasks[0].summary ?? '', /HUMAN 2PS1 \(already used by another course\).*HUMAN 2AR1/);
  assert.equal(tasks[0].candidates.length, 1);
  assert.equal(tasks[0].candidates[0].displayLabel, 'HUMAN 2AR1');
  assert.equal(tasks[0].candidates[0].sourceLabel, 'From file name');
  assert.equal(tasks[0].context.length, 0);
});

test('building office lines attach to the instructor instead of creating a fake contact, and tentative single dates do not block onboarding', async () => {
  const res = await importSyllabus({
    filename: 'HUM-2AR1-Fall2026.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'HUM 2AR1 - Adaptability and Resiliency', y: 740 },
        { text: 'Fall 2026', y: 724 },
        { text: 'Professor', y: 690 },
        { text: 'Dr. Caleb Wellum', y: 674 },
        { text: 'Assistant Professor, Faculty of Humanities', y: 658 },
        { text: 'wellumc@mcmaster.ca', y: 642 },
        { text: 'Chester New Hall (CNH) 228', y: 626 },
        { text: 'Office Hours: Mondays, 2-3pm, Fridays, 11am-12pm, or by appointment', y: 610 },
        { text: 'Teaching Assistant', y: 580 },
        { text: 'Francis Germain', y: 564 },
        { text: 'germainf@mcmaster.ca', y: 548 },
        { text: 'Office Hours TBA', y: 532 },
        { text: 'Evaluation', y: 496 },
        { text: '- Midterm Test: 30%', y: 480 },
        { text: '- Final Exam: 70%', y: 464 },
        { text: 'The tentative date of the midterm is November 10th, 6:30PM-8:00PM.', y: 444 },
      ],
    }]),
  }, state);
  const draft = res.draft!;
  const people = draft.details?.people ?? [];
  assert.deepEqual(people.map(p => p.name), ['Dr. Caleb Wellum', 'Francis Germain']);
  assert.equal(people[0].office, 'Chester New Hall (CNH) 228');
  const wellumHours = (draft.activities ?? []).filter(a => a.kind === 'officeHours' && a.contactId === people[0].id);
  assert.equal(wellumHours.length, 2);
  assert.ok(wellumHours.every(a => a.person === 'Dr. Caleb Wellum'));

  const midterm = draft.assessments.find(a => /midterm/i.test(a.title));
  assert.equal(midterm?.dueDate, '2026-11-10');
  assert.equal(midterm?.deadlineStatus, 'tentative');
  assert.equal(resolutionTasks(draft, semester).filter(t => t.required).length, 0);
});

test('grading descriptions deduplicate identical scheme rules and keep optional Assignment 0 out of graded rules', async () => {
  const { describeAssessmentContribution, evaluateCourseGrade } = await import('../shared/gradingEngine');
  const policy = {
    mode: 'schemes' as const,
    selection: 'highest' as const,
    executable: true,
    schemes: [
      {
        id: 'a', label: 'Option A', totalWeightPercent: 100,
        rules: [
          { kind: 'bestOf' as const, label: 'Assignments (best 5 of 6): 10%', matchPattern: 'assignment', weightPercent: 10, count: 5, of: 6 },
          { kind: 'standard' as const, label: 'Final examination: 45%', matchPattern: 'final exam', weightPercent: 45 },
        ],
      },
      {
        id: 'b', label: 'Option B', totalWeightPercent: 100,
        rules: [
          { kind: 'bestOf' as const, label: 'Assignments (best 5 of 6): 10%', matchPattern: 'assignment', weightPercent: 10, count: 5, of: 6 },
          { kind: 'standard' as const, label: 'Final examination: 60%', matchPattern: 'final exam', weightPercent: 60 },
        ],
      },
    ],
  };
  assert.equal(describeAssessmentContribution('Assignment 1', null, policy, 'Assignments (best 5 of 6)'), '10% across the best 5 of 6');
  assert.equal(describeAssessmentContribution('Final examination', null, policy), 'Option A · 45% / Option B · 60%');
  assert.equal(describeAssessmentContribution('Assignment 0', null, policy, undefined, true), 'Optional');
  // Assignment 0 should not pollute a best-of assignment rule even if graded
  const grade = evaluateCourseGrade({ details: { gradingPolicy: policy } }, [
    { title: 'Assignment 0', weightPercent: 0, gradePercent: 100 },
    { title: 'Assignment 1', weightPercent: 2, gradePercent: 60 },
  ]);
  assert.equal(grade.currentGrade, 60);
});

test('single pass/fail assignment does not mark weighted course as passFail, while genuine pass/fail course does', async () => {
  const weightedCourse = await importSyllabus({
    filename: 'HIST-2T03-Fall2026.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'HIST 2T03 - Survey of Canadian History', y: 740 },
        { text: 'Fall 2026', y: 724 },
        { text: 'Assessment Breakdown', y: 696 },
        { text: '- Tutorial Attendance: 10%', y: 678 },
        { text: '- Tutorial Participation: 15%', y: 662 },
        { text: '- "Cite Specific" Footnotes Exercise (Pass/Fail): 5%', y: 646 },
        { text: '- Library Assignment: 20% (Due October 19)', y: 630 },
        { text: '- Research Essay: 20% (Due November 20)', y: 614 },
        { text: '- Final Exam: 30%', y: 598 },
        { text: 'This section is pass/fail (telling me at least one thing will get you a Pass).', y: 560 },
        { text: 'Campus skills are often not part of formal grading schemes.', y: 530 },
      ],
    }]),
  }, state);
  assert.notEqual(weightedCourse.draft!.details?.gradingMode, 'passFail');
  assert.notEqual(weightedCourse.draft!.details?.gradingMode, 'informational');

  const truePassFail = await importSyllabus({
    filename: 'COOP-1W00-Fall2026.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'COOP 1W00 - Career Preparation', y: 740 },
        { text: 'Fall 2026', y: 724 },
        { text: 'Grading', y: 696 },
        { text: 'This course is graded on a pass/fail basis. All four modules must be completed.', y: 676 },
      ],
    }]),
  }, state);
  assert.equal(truePassFail.draft!.details?.gradingMode, 'passFail');
});

test('assessment title cleanup strips singular counts, TBD suffixes, word-count qualifiers, and policy fragments', async () => {
  const res = await importSyllabus({
    filename: 'ENGL-2000-Fall2026.pdf',
    pdfBase64: positionedPdfPages([{
      lines: [
        { text: 'ENGL 2000 - Literary Studies', y: 740 },
        { text: 'Fall 2026', y: 724 },
        { text: 'Evaluation', y: 700 },
        { text: '1 oral seminar presentation', x: 60, y: 680 }, { text: '15%', x: 380, y: 680 },
        { text: '1 final research paper', x: 60, y: 664 }, { text: '35%', x: 380, y: 664 },
        { text: 'Mid-term exam TBD', x: 60, y: 648 }, { text: '20%', x: 380, y: 648 },
        { text: 'Essay (2000 words)', x: 60, y: 632 }, { text: '30%', x: 380, y: 632 },
        { text: 'Final exam makeup: TBD', x: 60, y: 590 },
        { text: 'are provided because each quiz is worth 1% of your grade', x: 60, y: 570 },
      ],
    }]),
  }, state);
  const titles = res.draft!.assessments.map(a => a.title);
  assert.ok(titles.includes('Oral seminar presentation'), `got ${titles}`);
  assert.ok(titles.includes('Final research paper'), `got ${titles}`);
  assert.ok(titles.includes('Mid-term exam'), `got ${titles}`);
  assert.ok(titles.includes('Essay'), `got ${titles}`);
  assert.equal(res.draft!.assessments.find(a => a.title === 'Mid-term exam')?.deadlineStatus, 'unannounced');
  assert.ok(!titles.some(t => /makeup|are provided/i.test(t)), `unexpected noise in ${titles}`);
});
