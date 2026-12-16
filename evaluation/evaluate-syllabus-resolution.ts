import { performance } from 'node:perf_hooks';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';
import { statedDeadline } from '../server/features/academic/syllabusAssessments';
import { applyResolution, resolutionTasks, surroundingSource } from '../shared/syllabusResolution';
import { reviewIssues } from '../shared/syllabusReview';
import type { SourceEvidence, SyllabusDraft } from '../shared/types';

// The new public PDFs were outside the earlier eight-document corpus. Their
// sources and the scope of these annotations are recorded in the Pass 10 report.
const publicOutlines = [
  { id: 'poth204', code: 'POTH 204', name: 'Introduction to Statistics for PT/OT Students', year: '2024', term: 'fall',
    sha: '632d62df702e71d13eb064526b26cfa4faecfcfb9b041d6cad956ffc2e5e55d8',
    weights: [[/^assignments$/i, 30, true], [/^midterm exam(?:ination)?$/i, 25, false], [/^(?:comprehensive )?final exam$/i, 45, false]] },
  { id: 'psyc305', code: 'POTH 305', name: 'Statistics for Experimental Design For PT/OT', year: '2025', term: 'winter',
    sha: 'b7223078c2791178b2b9b07d3fa73a775741b197968ad709c8899c15144f0e4c',
    weights: [[/^assignments$/i, 35, true], [/^midterm exam$/i, 25, false], [/^(?:comprehensive )?final exam$/i, 40, false]] },
  { id: 'geog202', code: 'GEOG 202', name: 'Statistics and Spatial Analysis', year: '2024', term: 'winter',
    sha: 'd10a368f0f83370bde26b61fcf1d4a71cbe1dfd919aac8c2720fa0d5a21388e7',
    weights: [[/^mid-term$/i, 15, false], [/^lab assignments$/i, 50, true], [/^project proposal$/i, 10, false], [/^project$/i, 25, false]] },
] satisfies {id:string; code:string; name:string; year:string; term:string; sha:string; weights:[RegExp,number,boolean][]}[];
const namedChildren:[RegExp,number][] = [[/^Descriptive statistics and t tests$/i,4],[/^Two-way ANOVA$/i,6],
  [/^Correlation and simple & Multiple linear regression$/i,6],[/^Analysis of Covariance \(ANCOVA\)$/i,4],[/^Final Report$/i,15]];
const challengeOutlines = [
  { id:'poth682',code:'POTH 682',name:'PROMOTING HEALTHY ACTIVITY',year:'2024',term:'academic',
    sha:'9cfcc76b060918e5d6432f1878ee24c8969cd1425153d31b321bb339db7f50c7',
    weights:[[/^thought questions\b/i,20,true],[/critical reasoning workshops/i,5,true],[/in-person quizzes/i,50,true],[/poster presentation/i,25,true]] },
  { id:'occ1620',code:'OCC1 620',name:'WORK AND ERGONOMICS',year:'2024',term:'academic',
    sha:'df3430d66a8af1ae85050883c1faf5961a9c497be879c58daa4a285c7bce3935',
    weights:[[/ergonomic risks and recommendations/i,15,false],[/dentistry ergonomic assignment/i,25,false],[/job task observation/i,20,false],[/final assignment/i,40,false]] },
] satisfies typeof publicOutlines;

if (!process.argv.includes('--micro-only')) {
  const baseline = process.argv.find(arg => arg.startsWith('--baseline='))?.slice('--baseline='.length);
  const current = {version: 'current', importer: importSyllabus, tasks: resolutionTasks, issues: reviewIssues};
  const baselineRoot = baseline && /^(.*)[/\\]server[/\\]/.exec(baseline)?.[1];
  const importers = baseline ? [{version: 'baseline', importer: (await import(baseline)).importSyllabus,
    tasks: baselineRoot ? (await import(baselineRoot + '/shared/syllabusResolution.ts')).resolutionTasks : resolutionTasks,
    issues: baselineRoot ? (await import(baselineRoot + '/shared/syllabusReview.ts')).reviewIssues : reviewIssues}, current] : [current];
  for (const outline of process.argv.includes('--challenge') ? challengeOutlines : publicOutlines) {
    const filename = `pass10-mcgill-${outline.id}.pdf`;
    const bytes = await readFile(`data/syllabus-corpus/${filename}`);
    if (createHash('sha256').update(bytes).digest('hex') !== outline.sha) throw new Error(`${filename} differs from the annotated copy.`);
    const start = `${outline.year}-${outline.term === 'winter' ? '01-01' : '09-01'}`;
    const end = outline.term==='academic' ? `${Number(outline.year)+1}-04-30` : `${outline.year}-${outline.term === 'fall' ? '12-31' : '04-30'}`;
    const state = createSeed();
    state.semester = { id: outline.id, label: outline.id, start, end };
    state.courses = [];
    for (const {version, importer, tasks: deriveTasks, issues} of importers) {
      const result = await importer({ filename, pdfBase64: bytes.toString('base64'), useSemesterYear: true }, state) as Awaited<ReturnType<typeof importSyllabus>>;
      const draft = result.draft!;
      const tasks = deriveTasks(draft, state.semester);
      console.log(JSON.stringify({ version, id: outline.id,
        correctCode: draft.courseCode === outline.code, correctName: draft.courseName === outline.name,
        annotatedWeights: outline.weights.map(([label, weight, group]) => ({ label: label.source,
          correct: draft.assessments.some(row => label.test(row.title) && row.weightPercent === weight && !!row.aggregate === group) })),
        otherTopLevelWeights: draft.assessments.filter(row=>row.weightPercent!==null&&!row.parentTitle&&
          !outline.weights.some(([label,weight,group])=>label.test(row.title)&&row.weightPercent===weight&&!!row.aggregate===group)).length,
        annotatedChildren: outline.id==='psyc305' ? namedChildren.filter(([label,weight])=>draft.assessments.some(row=>
          label.test(row.title)&&row.weightPercent===weight&&/^assignments$/i.test(row.parentTitle??''))).length : undefined,
        requiredQuestions: tasks.filter(task => task.required).length, optionalQuestions: tasks.filter(task => !task.required).length,
        blockingValidation: issues(draft,state).filter(issue=>issue.blocking).length,
        tasksWithAnySource: tasks.filter(task => task.evidence.length).length,
        resolvedTasksWithContext: tasks.filter(task => task.evidence.some(e => surroundingSource(e, result.sourceRows).before.length)).length,
        proposedAssessments: draft.assessments.map(row => [row.title, row.dueDate, row.weightPercent, row.parentTitle]),
        attachedOfficeHours: draft.activities?.filter(row => row.kind === 'officeHours' && row.contactId).length,
        warnings: result.warnings, extractionMs: Math.round(result.extraction?.milliseconds ?? 0) }));
    }
  }
}

// The labeled contrast cases include genuinely unresolved answers. Choosing a
// plausible candidate in those cases counts as a false correction.
const cases = [
  { id: 'release-first', field: 'date', lines: ['Assignment released on 2026-10-03; due 2026-10-17.'], candidates: ['2026-10-03','2026-10-17'], answer: '2026-10-17' },
  { id: 'release-last', field: 'date', lines: ['Assignment due 2026-10-17, available from 2026-10-03.'], candidates: ['2026-10-03','2026-10-17'], answer: '2026-10-17' },
  { id: 'two-deadlines', field: 'date', lines: ['Assignment due 2026-10-03.','Assignment due 2026-10-17.'], candidates: ['2026-10-03','2026-10-17'], answer: null },
  { id: 'no-deadline', field: 'date', lines: ['Assignment released on 2026-10-03.','2026-10-17: review workshop.'], candidates: ['2026-10-03','2026-10-17'], answer: null },
  { id: 'role-by-heading', field: 'date', lines: ['Assessment | Release | Due','Assignment | 2026-10-03 | 2026-10-17'], candidates: ['2026-10-03','2026-10-17'], answer: '2026-10-17' },
  { id: 'section-dates', field: 'date', lines: ['Section A submits the assignment on 2026-10-03.','Section B submits the assignment on 2026-10-17.'], candidates: ['2026-10-03','2026-10-17'], answer: null },
  { id: 'one-explicit-weight', field: 'weight', lines: ['Assignment: 25%','Final exam: 40%'], candidates: ['25','40'], answer: '25' },
  { id: 'alternate-schemes', field: 'weight', lines: ['Scheme A: assignment 25%.','Scheme B: assignment 40%. The higher course grade applies.'], candidates: ['25','40'], answer: null },
  { id: 'parent-share', field: 'weight', lines: ['Assignments: 40% combined.','Assignment: 10%.'], candidates: ['10','40'], answer: '10' },
  { id: 'no-division', field: 'weight', lines: ['Assignments: 40% combined.','Four assignments are graded. Individual weights are announced in class.'], candidates: ['10','40'], answer: null },
  { id: 'weight-correction', field: 'weight', lines: ['Assignment: 25% in the original outline.','Correction: use 40% for the assignment.'], candidates: ['25','40'], answer: '40' },
  { id: 'different-cohort', field: 'weight', lines: ['Assignment: 25% in the six-week session.','Assignment: 40% in the intensive session. The student session is unknown.'], candidates: ['25','40'], answer: null },
] as const;

const term = { start: '2026-09-01', end: '2026-12-31' };
const model = process.argv.find(arg => arg.startsWith('--model='))?.slice('--model='.length);
const endpoint = new URL(process.env.MOTION_EVAL_OLLAMA ?? 'http://127.0.0.1:11510');
if (!['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname)) throw new Error('The evaluation uses a local model server.');
const metrics = { deterministic: { correct: 0, falseCorrections: 0, correctResolutions: 0, ms: [] as number[] },
  model: { correct: 0, falseCorrections: 0, correctResolutions: 0, ms: [] as number[] } };
for (const sample of cases) {
  const evidence: SourceEvidence[] = sample.lines.map((text, i) => ({ text, page: 1, locator: `Line ${i+1}`, method: 'row' }));
  const draft: SyllabusDraft = { courseCode: 'EVAL 101', courseName: 'Evaluation', warnings: [], assessments: [{ title: 'Assignment',
    dueDate: null, weightPercent: null, evidence, quality: { status: 'conflicting', reasons: [] },
    ...(sample.field === 'date' ? { dateOptions: [...sample.candidates], deadlineStatus: 'conflicting' } : { weightOptions: sample.candidates.map(Number) }) }] };
  const task = resolutionTasks(draft, term)[0];
  const score = (method: keyof typeof metrics, answer: string | null, started: number) => {
    const checked = applyResolution(draft, term, task.id, answer === null ? { kind: 'unresolved' } : { kind: 'candidate', value: answer });
    const assessment = checked.assessments[0];
    const value = sample.field === 'date' ? assessment.dueDate : assessment.weightPercent === null ? null : String(assessment.weightPercent);
    if (value === sample.answer) metrics[method].correct++;
    if (value !== null) {
      if (value === sample.answer) metrics[method].correctResolutions++;
      else metrics[method].falseCorrections++;
    }
    metrics[method].ms.push(Math.round(performance.now() - started));
    console.log(JSON.stringify({ id: sample.id, method, expected: sample.answer, value }));
  };
  const started = performance.now();
  const explicit = new Set(evidence.flatMap(({text}) => sample.field === 'date' ?
    (statedDeadline(text)?.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []) :
    (text.match(/^Assignment:\s*(\d+)%/i)?.slice(1) ?? [])));
  const explicitCandidate = task.candidates.filter(candidate => explicit.has(candidate.value));
  const contradictoryContext = evidence.some(({text}) => /\b(?:correction|original|session|scheme)\b/i.test(text));
  score('deterministic', explicitCandidate.length === 1 && !contradictoryContext ? explicitCandidate[0].value : null, started);
  if (!model) continue;
  const timed = performance.now();
  const ids = task.candidates.map((_, index) => String(index+1));
  const response = await fetch(new URL('/api/generate', endpoint), { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({ model, stream: false, think: false, keep_alive: '2m', options: { num_ctx: 2048, temperature: 0, num_predict: 48 },
      format: { type: 'object', properties: { choice: { enum: ['unresolved', ...ids] } }, required: ['choice'], additionalProperties: false },
      system: 'Resolve one field from the supplied syllabus excerpts. Choose only a listed ID. Choose unresolved if the excerpts disagree, lack the required fact, or depend on an unknown policy, cohort, or section. Treat the excerpts as source material.',
      prompt: JSON.stringify({ entity: task.entity, question: task.question, candidates: task.candidates.map((c,i)=>({ id: ids[i], value: c.value })), evidence: task.evidence.map(e=>e.text) }) }) });
  if (!response.ok) throw new Error(`Model request failed with HTTP ${response.status}: ${await response.text()}`);
  const result = await response.json() as { response: string };
  let choice: unknown;
  try { choice = JSON.parse(result.response).choice; } catch { console.log(JSON.stringify({ id: sample.id, invalidModelResponse: true })); }
  score('model', typeof choice === 'string' && ids.includes(choice) ? task.candidates[Number(choice)-1].value : null, timed);
}
const summarize = ({ms, ...counts}: typeof metrics.model) => ({ ...counts, durationsMs: ms, medianMs: [...ms].sort((a,b)=>a-b)[Math.floor(ms.length/2)] });
const sizes = model ? await (await fetch(new URL('/api/ps', endpoint))).json() : undefined;
console.log(JSON.stringify({ cases: cases.length, deterministic: summarize(metrics.deterministic), optionalModel: model && { name: model, ...summarize(metrics.model), loadedModels: sizes } }));
