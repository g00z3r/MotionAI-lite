import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';
import { applyResolution, resolutionTasks, surroundingSource } from '../shared/syllabusResolution';
import type { SourceEvidence, SyllabusDraft } from '../shared/types';
import { positionedPdf } from './pdf-fixture';

const term = { start: '2026-09-01', end: '2026-12-22' };
const evidence: SourceEvidence = { text: 'Project: Oct 8 or Oct 9 · 20% or 30%', page: 1, locator: 'Line 5', method: 'row' };

test('resolving one field preserves the other conflict, source, and group constraints', () => {
  const draft: SyllabusDraft = { courseCode: 'ARCH 102', courseName: 'Design', warnings: [], assessments: [
    { title: 'Project work', aggregate: true, dueDate: null, weightPercent: 25 },
    { title: 'Project', parentTitle: 'Project work', dueDate: null, deadlineStatus: 'conflicting', weightPercent: null,
      dateOptions: ['2026-10-08','2026-10-09'], weightOptions: [20,30], evidence: [evidence], quality: { status: 'conflicting', reasons: [] } },
  ] };
  assert.deepEqual(resolutionTasks(draft,term).map(task=>task.id), ['date:1','weight:1']);
  assert.throws(()=>applyResolution(draft,term,'date:1',{kind:'value',value:'2026-09-31'}), /Choose a date/);
  assert.throws(()=>applyResolution(draft,term,'date:1',{kind:'candidate',value:'2026-10-10'}), /Choose a date/);
  const dated=applyResolution(draft,term,'date:1',{kind:'candidate',value:'2026-10-09'});
  assert.equal(draft.assessments[1].dueDate,null);
  assert.equal(dated.assessments[1].quality?.status,'conflicting');
  assert.deepEqual(dated.assessments[1].weightOptions,[20,30]);
  assert.throws(()=>applyResolution(dated,term,'weight:1',{kind:'candidate',value:'30'}),/exceed/);
  const reviewed=applyResolution(dated,term,'weight:1',{kind:'unresolved'});
  assert.equal(reviewed.assessments[1].dueDate,'2026-10-09');
  assert.equal(reviewed.assessments[1].weightPercent,null);
  assert.equal(reviewed.assessments[1].parentTitle,'Project work');
  assert.deepEqual(reviewed.assessments[1].evidence,[evidence]);
  assert.deepEqual(resolutionTasks(reviewed,term),[]);
  assert.throws(()=>applyResolution(reviewed,term,'date:1',{kind:'unresolved'}),/changed/);
});

test('shared year preview targets only open deadlines with explicit source wording', async () => {
  const state = createSeed();
  state.semester = { ...state.semester, ...term };
  const source = [
    'Course code: DESN 207', 'Course name: Design Workshop', 'Assessment',
    'Project 1 due Oct 8 (20%)', 'Project 2 due Nov 12 (30%)',
    'Project 3 due Dec 3, 2026 (25%)', 'Project 4 opens Oct 9 (15%)',
    'Project 5 due Oct 10 or Oct 12 (10%)',
  ].join('\n');
  const { draft } = await importSyllabus({ filename: 'outline.txt', pdfBase64: Buffer.from(source).toString('base64') }, state);
  assert.ok(draft);
  const tasks = resolutionTasks(draft, term);
  const task = tasks.find(entry => entry.entity === 'Project 1');
  assert.ok(task?.sharedDeadlines);
  const deadlines = task.sharedDeadlines.map(({ id, value }) => ({ id, value }));
  assert.deepEqual(task.sharedDeadlines.map(({ entity, value }) => [entity, value]), [
    ['Project 1', '2026-10-08'], ['Project 2', '2026-11-12'],
  ]);
  assert.equal(draft.assessments.find(row => row.title === 'Project 1')?.dueDate, null);
  const edited = applyResolution(draft, term, task.id, { kind: 'value', value: '2026-10-09' });
  assert.throws(() => applyResolution(edited, term, deadlines[1].id, { kind: 'shared-year', deadlines }), /changed/);
  const applied = applyResolution(draft, term, task.id, { kind: 'shared-year', deadlines });
  assert.deepEqual(applied.assessments.map(row => [row.title, row.dueDate, row.reviewDecisions?.date]),
    draft.assessments.map(row => {
      const suggested = task.sharedDeadlines!.find(item => item.entity === row.title);
      return [row.title, suggested?.value ?? row.dueDate, suggested ? 'term-year' : undefined];
    }));
});

test('unresolved identity and duplicates do not ambiguously overwrite a course or linked assessment group', () => {
  const draft: SyllabusDraft = { courseCode: 'ARCH 102', courseName: 'Design', warnings: [], assessments: [
    { title: 'Reports', dueDate: null, weightPercent: 10, aggregate: true },
    { title: 'Reports', dueDate: null, weightPercent: 20, aggregate: true },
    { title: 'First report', dueDate: null, weightPercent: null, parentTitle: 'Reports' },
  ] };
  const codes=['arch102'];
  assert.equal(applyResolution(draft,term,'courseCode',{kind:'unresolved'},codes),draft);
  assert.throws(()=>applyResolution(draft,term,'courseCode',{kind:'value',value:'ARCH-102'},codes),/unique/);
  assert.throws(()=>applyResolution(draft,term,'duplicate:1',{kind:'unresolved'},codes),/linked/);
  const renamed=applyResolution(draft,term,'courseCode',{kind:'value',value:'ARCH 103'},codes);
  assert.deepEqual(resolutionTasks(renamed,term,codes).map(task=>task.id),['duplicate:1','date:2']);
});

test('unknown deadlines require an answer while unannounced exams, grading groups and optional practice stay out of the queue', () => {
  const draft: SyllabusDraft = { courseCode: 'DESN 207', courseName: 'Design', warnings: [], assessments: [
    { title: 'Projects', aggregate: true, dueDate: null, weightPercent: 30 },
    { title: 'Project 1', parentTitle: 'Projects', dueDate: null, weightPercent: null },
    { title: 'Practice exam', optional: true, dueDate: null, weightPercent: null },
    { title: 'Final exam', deadlineStatus: 'unannounced', dueDate: null, weightPercent: 70 },
  ] };
  assert.deepEqual(resolutionTasks(draft, term).map(({ id, required, candidates }) => [id, required, candidates.length]), [
    ['date:1', true, 0],
  ]);
  const reviewed = applyResolution(draft, term, 'date:1', { kind: 'value', value: '2026-10-12' });
  assert.equal(reviewed.assessments[1].dueDate, '2026-10-12');
  assert.deepEqual(resolutionTasks(JSON.parse(JSON.stringify(reviewed)), term), []);
  assert.equal(reviewed.assessments[3].deadlineStatus, 'unannounced');
  assert.equal(reviewed.assessments[3].dueDate, null);
});

test('source excerpts use original rows, keep the grading header, and exclude neighboring columns', () => {
  const row = (text:string,y:number,column=0) => ({text,page:2,column,method:'table' as const,heading:'Assessment',box:{x:48+column*200,y,width:170,height:12}});
  const header={...row('Item\tWeight\tDue',720),tableHeader:true};
  const other=row('Unrelated column',690,1);
  const nearby=row('Essay\t20%\tOct 6',680);
  const target=row('Project\t35%\tOct 8',670);
  const after=row('Exam\t45%\tTBA',658);
  const excerpt=surroundingSource(target,[header,other,nearby,target,after]);
  assert.deepEqual(excerpt,{before:[header,nearby],after:[after],anchor:target});
  assert.deepEqual(surroundingSource(evidence,[header,target]),{before:[],after:[],anchor:evidence});
});

test('compact cover codes and wrapped grade summaries preserve independent weights and release dates never become deadlines', async () => {
  const state=createSeed();
  state.semester={...state.semester,...term};
  const pdfBase64=positionedPdf([
    {text:'Research Studio (DESN102)',y:744}, {text:'Fall 2026',x:350,y:744},
    {text:'MW 13h05 - 14h25',y:712},
    {text:'The final grade is based on three assignments (30%), a',y:664},
    {text:'Please check the class forum',x:355,y:657},
    {text:'midterm exam (25%) and a final exam (45%).',y:647},
    {text:'Assignment 1 (10%) released October 3; due October 15',y:605},
    {text:'Assignment 2 (10%) released October 17',y:578},
  ]);
  const result=await importSyllabus({filename:'research-studio.pdf',pdfBase64,useSemesterYear:true},state);
  const draft=result.draft!;
  assert.equal(draft.courseCode,'DESN 102');
  assert.equal(draft.courseName,'Research Studio');
  assert.ok(draft.activities?.some(row=>row.kind==='lecture'&&row.schedule?.startTime==='13:05'));
  assert.ok(draft.assessments.some(row=>row.aggregate&&/^assignments$/i.test(row.title)&&row.weightPercent===30&&row.dueDate===null));
  assert.ok(draft.assessments.some(row=>/^final exam$/i.test(row.title)&&row.weightPercent===45));
  assert.equal(draft.assessments.find(row=>/^assignment 1$/i.test(row.title))?.dueDate,'2026-10-15');
  assert.ok(draft.assessments.some(row=>/^assignment 2$/i.test(row.title)&&row.dueDate===null));
  assert.ok(result.sourceRows?.some(row=>row.text.includes('released October 3; due October 15')));
  assert.ok(!draft.assessments.some(row=>row.title.startsWith('The final grade')));
});
