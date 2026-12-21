import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importDocument, readAnnotation } from '../training-lab/core/corpus';
import { buildDataset, exportDataset, importDataset, readExamples } from '../training-lab/core/dataset';
import { loadDocument } from '../training-lab/core/examples';
import { runQueue } from '../training-lab/core/queue';
import { applyPatch } from '../training-lab/core/review';
import { importSemanticResponses, semanticBundle } from '../training-lab/core/semanticBatch';
import { semanticCandidates } from '../training-lab/core/semanticCandidates';
import { evaluateSemanticGrade } from '../training-lab/core/semanticGrades';
import { semanticItems } from '../training-lab/core/semanticReview';
import { observationSchema, semanticTasks, type Observation, type SemanticFact } from '../training-lab/core/semanticSchema';
import { assignSplits, readSplits, reserveInstitution } from '../training-lab/core/splits';
import { taskLabels } from '../training-lab/core/tasks/semantic';
import { loadModel, predictLabels, train } from '../training-lab/core/train';
import { reproduce } from '../training-lab/core/registry';
import { taskDefinitions } from '../training-lab/core/learn/predict';
import { labPath, writeFileAtomic, writeJson } from '../training-lab/core/storage';
import { describeAssessmentContribution, evaluateCourseGrade, gradingSelection } from '../shared/gradingEngine';
import type { GradingPolicy } from '../shared/types';

const human = { type: 'human', id: 'synthetic-reviewer' } as const;
const other = { type: 'human', id: 'second-reviewer' } as const;
const external = { type: 'external-ai', id: 'reviewer' } as const;
const observed = (fact: SemanticFact, row = 0): Observation => ({ state: 'explicit', fact, evidence: [{row}] });

async function isolated(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-semantics-'));
  const previous = process.env.LAB_DIR;
  process.env.LAB_DIR = dir;
  try { await run(dir); }
  finally {
    if (previous === undefined) delete process.env.LAB_DIR;
    else process.env.LAB_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}

test('semantic review preserves verified legacy records and separates stale, disputed and external proposals', async () => isolated(async dir => {
  const text = [
    'BIOL 4A03: Field Ecology', 'Fall 2027', 'Teaching schedule',
    'Tutorials: Tuesday 11:30-12:20', 'Assessments',
    'In-person midterm: 40%, Oct 12, 2027', 'Research essay: 60%, Dec 3, 2027',
    'There will be six quizzes.', 'Research essay due Dec 3, 2027 (see schedule)',
    'A passing grade on the final exam is required to pass the course.',
    'Reading week: No labs October 19, 2027.', 'This essay is worth 60%.',
  ].join('\n');
  const imported = await importDocument('Ecology.txt',Buffer.from(text),{ actor:human,institution:'Synthetic A' });
  const docId = imported.docId!;
  assert.equal((await runQueue()).succeeded,1);
  await applyPatch(docId,{ops:[{op:'approveDocument'}]},human);
  const oldAnnotation = (await readAnnotation(docId))!;
  const document = await loadDocument(docId);
  const layout = document.layout!;
  const candidates = semanticCandidates(document.interpretation!.draft, layout);
  assert.ok(candidates.some(c => c.observation.fact.kind === 'audit' && c.observation.fact.check === 'expected-count'));
  assert.ok(candidates.some(c => c.observation.fact.kind === 'grading' && 'clause' in c.observation.fact.rule));
  const inferred = candidates.find(c => c.observation.fact.kind === 'assessment' && c.observation.fact.type === 'midterm');
  assert.ok(inferred);
  assert.ok(candidates.every(c => observationSchema.safeParse(c.observation).success));
  const sourceRow = layout.rows.findIndex(r => r.text.includes('In-person midterm'));
  const interpretation = observed({kind:'assessment', title:'In-person midterm',type:'midterm',delivery:'in-person'},sourceRow);
  const annotation = await applyPatch(docId,{baseRev:oldAnnotation.rev,ops:[{op:'reviewSemantic',id:inferred.id,observation:interpretation}]},human);
  const bundle = await semanticBundle({docId,kind:'assessment'});
  assert.ok(bundle.document.rows.some(row => row.index === sourceRow));
  assert.equal(bundle.document.baseRev,annotation.rev);
  assert.ok(bundle.schema.properties);
  const proposed = {...interpretation, fact:{...interpretation.fact,type:'exam'}};
  const response = JSON.stringify({protocol:'motion-semantic-v1',docId,baseRev:annotation.rev,ops:[{op:'reviewSemantic',id:inferred.id,observation:proposed}]});
  const result = await importSemanticResponses(response,external);
  assert.equal(result.results[0].result?.mode,'propose');
  assert.equal((await importSemanticResponses(response,external)).results[0].code,'CONFLICT');
  let current = (await readAnnotation(docId))!;
  let item = semanticItems(candidates,current).find(c => c.id === inferred.id)!;
  assert.equal(item.verification,'verified');
  assert.deepEqual(current.records,oldAnnotation.records);
  assert.deepEqual(item.reviewed?.observation,interpretation);
  assert.equal(item.proposals.length,1);
  assert.notDeepEqual(item.original,item.proposals[0].observation);
  await assert.rejects(applyPatch(docId,{ops:[{op:'reviewSemantic',id:inferred.id,observation:{...interpretation,evidence:[{row:sourceRow,quote:'missing quote'}]}}]},human),/does not match/);
  await assert.rejects(applyPatch(docId,{ops:[{op:'reviewSemantic',id:'manual-link',observation:observed({kind:'relation',type:'component-of',from:inferred.id,to:'unknown'})}]},human),/unknown item/);
  assert.equal((await readAnnotation(docId))!.rev,current.rev);
  await applyPatch(docId,{ops:[{op:'dismissSemanticProposal',id:inferred.id,actor:external,reason:'The title explicitly states midterm.'}]},other);
  await applyPatch(docId,{ops:[{op:'reviewSemantic',id:inferred.id,observation:interpretation}]},other);
  current = (await readAnnotation(docId))!;
  item = semanticItems(candidates,current).find(c => c.id === inferred.id)!;
  assert.equal(item.verification,'independently-validated');
  assert.equal(item.proposals.length,0);
  const {manifest} = await buildDataset({minVerification:'independently-validated',requireHuman:true});
  const data = await readExamples(manifest.version,'assessment-type');
  assert.deepEqual(data.map(e=>e.label),['midterm']);
  const zip = join(dir,'dataset.zip');
  await exportDataset(manifest.version,zip);
  assert.equal((await importDataset(zip)).version,manifest.version);
  assert.match(await readFile(labPath('documents',docId,'annotation.log.jsonl'),'utf8'),/dismissSemanticProposal/);
}));

test('semantic grading uses scheme IDs and explicit scope for nested, point and conditional policies', () => {
  const a = (id:string) => ({ id,observation:observed({kind:'assessment',title:id,type:'quiz'}) });
  const rule = (id:string,r:Extract<SemanticFact,{kind:'grading'}>['rule']) => ({id,observation:observed({kind:'grading',label:id,rule:r})});
  const weight = (id:string,from:string,to:string,weights:{weightPercent?:number;points?:number}) =>
    ({id,observation:observed({kind:'relation',type:'weight-of',from,to,...weights})});
  const nodes = [
    a('quiz-a'),a('quiz-b'),a('quiz-c'),a('exam'),
    rule('best',{kind:'best-of',members:['quiz-a','quiz-b','quiz-c'],keep:2}),
    rule('drop',{kind:'drop-lowest',members:['quiz-a','quiz-b','quiz-c'],drop:1}),
    weight('first-a','best','first',{weightPercent:60}),weight('first-b','exam','first',{weightPercent:40}),
    weight('second-a','drop','second',{points:20}),weight('second-b','exam','second',{points:80}),
    rule('first',{kind:'weighted',members:['first-a','first-b']}),rule('second',{kind:'points',members:['second-a','second-b']}),
  ];
  const scores = {'quiz-a':80,'quiz-b':90,'quiz-c':60,exam:75};
  const selection = (mode:'highest'|'student-choice') => rule('alternatives',{kind:'alternative',members:['first','second'],selection:mode});
  assert.deepEqual({...evaluateSemanticGrade([...nodes,selection('highest')],{policy:'alternatives',scores})},
    {executable:true,percent:81,activeScheme:'first',schemes:Object.assign(Object.create(null),{first:81,second:77})});
  assert.equal((evaluateSemanticGrade([...nodes,selection('student-choice')],{policy:'alternatives',selected:'second',scores}) as {percent:number}).percent,77);
  assert.equal(evaluateSemanticGrade([...nodes,selection('student-choice')],{policy:'alternatives',scores}).executable,false);
  assert.equal(evaluateSemanticGrade(nodes,{policy:'first',scores:{'quiz-a':80,'quiz-b':90,'quiz-c':60}}).executable,false);
  assert.equal(evaluateSemanticGrade([...nodes,rule('pass',{kind:'threshold',clause:'must pass exam',members:['exam']})],{policy:'first',scores}).executable,false);
  const cyclic = [rule('x',{kind:'best-of',keep:1,members:['y']}),rule('y',{kind:'best-of',keep:1,members:['x']})];
  assert.equal(evaluateSemanticGrade(cyclic,{policy:'x',scores}).executable,false);
});

test('semantic task artifacts reproduce from frozen feature and dataset inputs', async () => isolated(async () => {
  const datasetVersion = 'ds-synthetic-semantic';
  const stage = (i:number) => i < 14 ? 'train' : 'validation';
  await writeJson(labPath('datasets',datasetVersion,'manifest.json'),{version:datasetVersion,schemaVersion:1,createdAt:new Date().toISOString()});
  for (const task of semanticTasks) {
    const [left,right] = taskDefinitions[task].classes;
    const examples = Array.from({length:24},(_,i) => ({
      id:`example-${i}`,docId:`synthetic-${i}`,task,split:stage(i),label:i%2 ? right : left,baseline:left,
      labelSource:{kind:'explicit',verification:'verified',actors:['human:synthetic-reviewer']},
      input:{context:[i%2 ? 'separate proctored meeting' : 'written independent task'],anchors:[i%2 ? 'second prompt' : 'first prompt'],
        headings:['Course outline'],columnRoles:[],pageSpan:0,rowSpan:0,cellCount:1},
    }));
    await writeFileAtomic(labPath('datasets',datasetVersion,`${task}.jsonl`),examples.map(e=>JSON.stringify(e)).join('\n'));
    const run = await train({task,datasetVersion,grid:[1],epochs:35});
    assert.equal(run.metrics.validation?.model.accuracy,1,task);
    assert.equal(run.metrics.validation?.decisionStump?.accuracy,1,task);
    assert.equal(run.metrics.validation?.baseline.accuracy,0.5,task);
    assert.deepEqual(predictLabels(await loadModel(task,run.artifact.modelVersion),await readExamples(datasetVersion,task)),examples.map(e=>e.label),task);
    assert.equal((await reproduce(task,run.artifact.modelVersion)).reproduced,true,task);
  }
  assert.deepEqual(taskLabels({kind:'relation',type:'same-record',from:'a',to:'b'}),[['relationship-kind','same-record'],['reconciliation','same-record']]);
}));

test('student grade projection waits for an explicit scheme and displays grouped contributions', () => {
  const rule = (matchPattern: string, weightPercent: number) => ({ kind:'standard' as const,label:matchPattern,matchPattern,weightPercent });
  const policy: GradingPolicy = { mode:'schemes',selection:'studentChoice',executable:true,schemes:[
    { id:'first',label:'First option',totalWeightPercent:100,rules:[rule('midterm',40),rule('final exam',60)] },
    { id:'second',label:'Second option',totalWeightPercent:100,rules:[rule('midterm',65),rule('final exam',35)] },
  ] };
  const course = { details:{ gradingPolicy:policy } };
  const grades = [{title:'Midterm',weightPercent:0,gradePercent:89},{title:'Final Exam',weightPercent:0,gradePercent:71}];
  assert.equal(evaluateCourseGrade(course,grades).executable,false);
  assert.equal(evaluateCourseGrade(course,grades,'first').currentGrade,78);
  assert.equal(evaluateCourseGrade(course,grades,'second').currentGrade,83);
  assert.equal(describeAssessmentContribution('Midterm',null,policy),'First option · 40% / Second option · 65%');
  assert.equal(describeAssessmentContribution('Essay draft',null,undefined,'Research essay'),'Counts toward Research essay');
  assert.equal(gradingSelection('Option A: best 5 of 6 quizzes. Option B: 30% final.'),undefined);
  assert.equal(gradingSelection('Students can choose a grading scheme.'),'studentChoice');
  assert.equal(gradingSelection('Your final mark is the higher of the two — automatically'),'highest');
});

test('a reserved new institutional layout starts in the locked holdout', async () => isolated(async () => {
  await reserveInstitution('Synthetic Holdout University');
  const imported = await importDocument('Outline.txt',Buffer.from('SOCI 7A03: Sociology\nFall 2027\nAssignments\nEssay: 80%\nMidterm: 20%'),
    { actor:human,institution:'Synthetic Holdout University' });
  await runQueue();
  await assignSplits();
  const splits = await readSplits();
  assert.equal(splits.groups[splits.docGroup[imported.docId!]].split,'test');
  assert.equal(splits.groups[splits.docGroup[imported.docId!]].locked,true);
}));
