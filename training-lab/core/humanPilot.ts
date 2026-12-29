import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readMeta, readSource, sourcePath } from './corpus';
import { readGoldDocuments, readManifest, type DatasetExample } from './dataset';
import { evaluateInterpreter, saveRun } from './evaluate';
import { humanDocuments, humanEligibility, makeHumanJobs, selectPilot, splitInfo } from './humanJobs';
import { activeHumanDecisions, disagreement, readHumanPilot, readHumanState, updateHumanState, type HumanExperiment, type HumanPilot } from './humanReview';
import type { HumanDecision, HumanJob } from './humanSchema';
import { motionProduction, readLayout } from './interpreters';
import { draftRecords } from './records';
import { actorKey, type Actor } from './schemas';
import { LabError, labPath, now, readJson, safeId, sha256, stableHash, withLock, writeJson } from './storage';
import { baselineDateRole, dateMentions, mentionInput, surfaceIndex } from './tasks/dateRole';
import { loadDocument } from './examples';
import { importerVersionHeader } from '../../shared/runtime';

type Evaluation = Awaited<ReturnType<typeof evaluateInterpreter>>;
type Run = Evaluation & { id: string; codeFingerprint: string; datasetHash: string; cohort: string[]; comparisonRole: 'baseline' | 'candidate' | 'ai-only' };
const runPath = (id: string) => labPath('evaluations', safeId(id) + '.json');

async function sourceFingerprint() {
  const files = (await Promise.all(['server', 'shared', 'training-lab/core'].map(root => readdir(root, { recursive: true, withFileTypes: true }))))
    .flat().filter(e => e.isFile() && /\.(?:ts|json|gz)$/.test(e.name)).map(e => join(e.parentPath, e.name)).sort();
  const hashes = await Promise.all([...files, 'package-lock.json'].map(async path => [path, sha256(await readFile(path))]));
  return stableHash(hashes);
}

const rate = (correct: number, total: number) => total ? correct / total : null;
function metrics(run: Evaluation) {
  const assessment = run.records.byKind.assessment;
  const weight = run.fields.byField['assessment.weightPercent'] ?? { tp: 0, fn: 0, fp: 0 };
  const groupWeight = run.fields.byField['group.weightPercent'] ?? { tp: 0, fn: 0, fp: 0 };
  const deadline = run.deadlines;
  const relations = run.relationships;
  return {
    assessmentPrecision: assessment.precision, assessmentRecall: assessment.recall,
    assessmentF1: rate(2 * assessment.matched, assessment.predicted + assessment.gold),
    exactDeadlines: deadline.accuracy, deadlineCases: deadline.checked, incorrectDeadlineAssociations: deadline.incorrectAssociations,
    assessmentWeightAccuracy: rate(weight.tp, weight.tp + weight.fn), assessmentWeightCases: weight.tp + weight.fn,
    groupWeightAccuracy: rate(groupWeight.tp, groupWeight.tp + groupWeight.fn), groupWeightCases: groupWeight.tp + groupWeight.fn,
    groupingAccuracy: relations.accuracy, groupingCases: relations.checked,
    gradingSchemeAccuracy: run.gradingPolicy.accuracy, gradingCases: run.gradingPolicy.checked,
    unsupportedValues: run.unsupportedValues.count, unsupportedRate: run.unsupportedValues.rate,
    inventedOrDuplicateRecords: run.records.fabricatedOrDuplicate, syllabi: run.coverage.fullyReviewedInSplit,
  };
}

async function benchmark(pilot: Pick<HumanPilot, 'dataset' | 'datasetHash' | 'evaluationDocs'>, interpreter: string, role: Run['comparisonRole']) {
  const codeFingerprint = await sourceFingerprint();
  const evaluation = await evaluateInterpreter({ split: 'validation', datasetVersion: pilot.dataset, interpreter, save: false, docIds: new Set(pilot.evaluationDocs) });
  if (evaluation.coverage.fullyReviewedInSplit !== pilot.evaluationDocs.length) throw new LabError('CONFLICT', 'The benchmark cohort changed.');
  if (await sourceFingerprint() !== codeFingerprint) throw new LabError('CONFLICT', 'Importer files changed during evaluation. Rerun the experiment.');
  return saveRun('human-' + role, { ...evaluation, codeFingerprint, datasetHash: pilot.datasetHash, cohort: pilot.evaluationDocs, comparisonRole: role });
}

export async function prepareHumanPilot(dataset: string, limit = 100, refresh = false) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new LabError('INVALID_INPUT', 'Choose between 1 and 200 jobs.');
  const previous = await readHumanPilot();
  if (previous && (!refresh || (await readHumanState()).decisions.length)) {
    throw new LabError('CONFLICT', 'A pilot is already frozen. Refresh is available only before the first decision.');
  }
  const [manifest, gold, access] = await Promise.all([readManifest(dataset), readGoldDocuments(dataset), humanEligibility()]);
  const validation = gold.filter(d => d.usable && d.split === 'validation').map(d => d.docId);
  const evaluationDocs = [];
  const sourceHashes: Record<string, string> = {};
  for (const id of validation) {
    const meta = await readMeta(id);
    if (splitInfo(meta, access).split !== 'validation' || access.excluded.has(id) || access.screened.has(id)) continue;
    sourceHashes[id] = sha256(await readSource(meta));
    if (sourceHashes[id] !== meta.sha256) throw new LabError('CONFLICT', 'A validation file no longer matches its corpus receipt.');
    evaluationDocs.push(id);
  }
  if (!evaluationDocs.length) throw new LabError('INVALID_INPUT', 'Choose a dataset with complete, independent validation answer keys.');
  const baseline = await benchmark({ dataset, datasetHash: manifest.contentHash, evaluationDocs }, motionProduction.id, 'baseline');
  const frozenHeldOut = new Set(manifest.documents.filter(d => d.split !== 'train').map(d => d.docId));
  const available = (await humanDocuments(access)).filter(d => !frozenHeldOut.has(d.docId));
  const institutions = new Map<string, typeof available>();
  for (const meta of available) {
    const key = meta.institution?.value ?? '';
    if (!institutions.has(key)) institutions.set(key, []);
    institutions.get(key)!.push(meta);
  }
  // Round-robin institutions and take at most one revision per family for the pilot proposals.
  const pool: HumanJob[] = [];
  const seen = new Set<string>();
  const queues = [...institutions.values()];
  for (let i = 0; queues.some(q => q.length > i) && seen.size < Math.max(40, limit); i++) {
    for (const queue of queues) {
      const meta = queue[i];
      if (!meta) continue;
      const family = access.splits.docGroup[meta.docId] ?? meta.docId;
      if (seen.has(family)) continue;
      const [layout, bytes] = await Promise.all([readLayout(meta.docId), readSource(meta)]);
      const period = meta.academicPeriod?.value;
      if (!layout?.rows.length || !period || sha256(bytes) !== meta.sha256) continue;
      const result = await motionProduction.interpret({ filename: meta.filename, bytes, sourcePath: sourcePath(meta), period });
      const interpretation = { schemaVersion: 1, interpreter: motionProduction.id, version: motionProduction.version,
        at: now(), period, hash: stableHash(result.draft).slice(0, 16), milliseconds: 0, heapDeltaMb: 0, ...result };
      const doc = makeHumanJobs({ meta, layout, interpretation, annotation: (await loadDocument(meta.docId)).annotation }, access);
      pool.push(...doc.jobs);
      seen.add(family);
    }
  }
  const jobs = selectPilot(pool.filter(j => j.evidence.length), limit);
  if (!jobs.length) throw new LabError('INVALID_INPUT', 'No eligible source-backed jobs were found in this Lab.');
  const sum = (fn: (d: Evaluation['perDocument'][number]) => number) => baseline.perDocument.reduce((n, d) => n + fn(d), 0);
  const pilot: HumanPilot = { schemaVersion: 1, at: now(), dataset, datasetHash: manifest.contentHash, baseline: baseline.id,
    importer: baseline.interpreter, evaluationDocs, sourceHashes, jobs, codeFingerprint: baseline.codeFingerprint,
    failureCounts: { missedAssessments: sum(d => Number(d.missingByKind.assessment ?? 0)), inventedAssessments: sum(d => Number(d.fabricatedByKind.assessment ?? 0)),
      incorrectOrMissingDeadlines: sum(d => d.deadlineChecked - d.deadlineCorrect),
      incorrectOrMissingWeights: sum(d => d.fields['assessment.weightPercent']?.fn ?? 0),
      relationshipErrors: sum(d => d.relationsChecked - d.relationsCorrect), gradingErrors: sum(d => Number(d.policyChecked && !d.policyCorrect)),
      unsupportedValues: baseline.unsupportedValues.count } };
  if (await sourceFingerprint() !== baseline.codeFingerprint) throw new LabError('CONFLICT', 'Importer files changed during pilot preparation.');
  await withLock(async () => {
    const current = await readHumanPilot();
    if (current?.baseline !== previous?.baseline || current && (await readHumanState()).decisions.length) {
      throw new LabError('CONFLICT', 'The pilot changed or review started during preparation.');
    }
    if (current) await writeJson(labPath('human', 'archive', safeId(current.baseline) + '.json'), current);
    await writeJson(labPath('human', 'pilot.json'), pilot);
  });
  return { baseline: baseline.id, importer: baseline.interpreter, dataset, metrics: metrics(baseline), failureCounts: pilot.failureCounts,
    jobs: jobs.length, audits: jobs.filter(j => j.audit).length, documents: new Set(jobs.map(j => j.docId)).size, institutions: new Set(jobs.map(j => j.institution)).size,
    types: Object.fromEntries([...new Set(jobs.map(j => j.kind))].map(kind => [kind, jobs.filter(j => j.kind === kind).length])) };
}

async function eligibility() {
  const [state, access, pilot] = await Promise.all([readHumanState(), humanEligibility(), readHumanPilot()]);
  const active = activeHumanDecisions(state);
  const frozenHeldOut = new Set(pilot ? (await readManifest(pilot.dataset)).documents.filter(d => d.split !== 'train').map(d => d.docId) : []);
  const usable: HumanDecision[] = [];
  for (const d of active) {
    if (!d.actor.startsWith('human:') || !d.answer || ['insufficient', 'skip', 'extraction'].includes(d.action) ||
        !d.evidence.length || d.job.eligibility !== 'training' || frozenHeldOut.has(d.job.docId) || disagreement(state, d, active)) continue;
    const meta = await readMeta(d.job.docId);
    if (meta.sha256 !== d.job.hash || splitInfo(meta, access).eligibility !== 'training') continue;
    const layout = await readLayout(meta.docId);
    if (!layout || stableHash(layout.rows) !== d.job.layoutHash) continue;
    usable.push(d);
  }
  return { state, usable, active };
}

export async function exportHumanCorrections(options: { limit?: number; includeConsumed?: boolean; validated?: boolean } = {}) {
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new LabError('INVALID_INPUT', 'Choose 1 to 1000 contributions.');
  const { state, usable } = await eligibility();
  const consumed = new Set(state.experiments.flatMap(e => e.ids));
  const list = usable.filter(d => (options.includeConsumed || !consumed.has(d.id)) &&
    (!options.validated || state.checks[d.id]?.at(-1)?.outcome === 'validated'));
  const patterns: Record<string, number> = {};
  for (const d of list) if (d.category) patterns[d.category] = (patterns[d.category] ?? 0) + 1;
  return { schemaVersion: 1, available: list.length, patterns,
    contributions: list.sort((a, b) => Number(!!b.category) - Number(!!a.category) || b.job.priority - a.job.priority || a.at.localeCompare(b.at))
      .slice(0, limit).map(d => ({ ...d, checks: state.checks[d.id] ?? [], experiments: state.experiments.filter(e => e.ids.includes(d.id)).map(e => e.id) })) };
}

export async function checkHumanContributions(ids: string[], actor: Actor, rawNote: string, dispute = false) {
  if (!['human', 'agent'].includes(actor.type)) throw new LabError('NOT_ALLOWED', 'Use a human or development agent identity.');
  const note = z.string().trim().min(1).max(2000).parse(rawNote);
  if (!ids.length) throw new LabError('INVALID_INPUT', 'Provide contribution IDs.');
  const { active } = await eligibility();
  return updateHumanState(state => {
    const current = activeHumanDecisions(state);
    const at = now();
    for (const id of new Set(ids)) {
      const d = active.find(d => d.id === id);
      if (!d || !current.some(d => d.id === id) || d.actor === actorKey(actor) || !d.answer || !d.evidence.length) {
        throw new LabError('NOT_ALLOWED', 'Select a current, source-backed answer from a different reviewer.');
      }
      (state.checks[id] ??= []).push({ at, actor: actorKey(actor), outcome: dispute ? 'disputed' : 'validated', note });
    }
    return { checked: [...new Set(ids)], outcome: dispute ? 'disputed' : 'validated' };
  });
}

export async function humanDateExamples(): Promise<DatasetExample[]> {
  const { state, usable } = await eligibility();
  const mapped = new Map<string, DatasetExample>();
  for (const d of usable) {
    const check = state.checks[d.id]?.at(-1);
    if (check?.outcome !== 'validated' || d.answer?.kind !== 'deadline' || !d.answer.value.date ||
        !['exact', 'date-time'].includes(d.answer.value.state)) continue;
    const doc = await loadDocument(d.job.docId);
    if (!doc.layout || !doc.interpretation) continue;
    const date = d.answer.value.date;
    const mentions = dateMentions(doc.layout, d.job.period, doc.interpretation.draft.details?.term);
    const candidates = mentions.filter(m => m.date === date &&
      d.evidence.some(e => e.rowIndex === m.rowIndex && surfaceIndex(e.text, date) >= 0));
    if (candidates.length !== 1) continue;
    const mention = candidates[0];
    const id = d.job.docId + ':' + mention.id;
    if (mapped.has(id)) continue;
    mapped.set(id, { id, docId: d.job.docId, task: 'date-role', label: 'deadline', split: 'train',
      baseline: baselineDateRole(mention, draftRecords(doc.interpretation.draft, doc.layout.rows)),
      input: mentionInput(mention), labelSource: { kind: 'explicit', verification: check.actor.startsWith('human:') ? 'independently-validated' : 'verified',
        actors: [d.actor, check.actor], records: [d.id] } });
  }
  return [...mapped.values()];
}

async function requirePilot() {
  const pilot = await readHumanPilot();
  if (!pilot) throw new LabError('NOT_FOUND', 'Freeze the Human Training Pilot first.');
  if ((await readManifest(pilot.dataset)).contentHash !== pilot.datasetHash) throw new LabError('CONFLICT', 'The frozen dataset changed.');
  for (const [id, hash] of Object.entries(pilot.sourceHashes)) {
    if (sha256(await readSource(await readMeta(id))) !== hash) throw new LabError('CONFLICT', 'A frozen validation source changed.');
  }
  return pilot;
}

export async function compareHumanCandidate(options: { interpreter?: string; ids: string[]; details?: string; aiOnly?: string; control?: boolean }) {
  const pilot = await requirePilot();
  const interpreter = options.interpreter ?? motionProduction.id;
  if (options.control) {
    if (options.ids.length) throw new LabError('INVALID_INPUT', 'An AI-only control uses zero human contributions.');
    const run = await benchmark(pilot, interpreter, 'ai-only');
    return { control: run.id, metrics: metrics(run) };
  }
  const { state, usable } = await eligibility();
  const ids = [...new Set(options.ids)];
  const used = usable.filter(d => ids.includes(d.id) && state.checks[d.id]?.at(-1)?.outcome === 'validated');
  if (!ids.length || used.length !== ids.length) throw new LabError('NOT_ALLOWED', 'Provide eligible contribution IDs that were independently checked.');
  const details = z.string().trim().min(1).max(4000).parse(options.details);
  const baseline = await readJson<Run>(runPath(pilot.baseline));
  const aiOnly = options.aiOnly ? await readJson<Run>(runPath(options.aiOnly)) : undefined;
  if (aiOnly && (aiOnly.comparisonRole !== 'ai-only' || aiOnly.datasetHash !== pilot.datasetHash || stableHash(aiOnly.cohort) !== stableHash(pilot.evaluationDocs))) {
    throw new LabError('INVALID_INPUT', 'Use an AI-only control evaluated against this frozen cohort.');
  }
  const candidate = await benchmark(pilot, interpreter, 'candidate');
  const fresh = await eligibility();
  if (ids.some(id => !fresh.usable.some(d => d.id === id) || fresh.state.checks[id]?.at(-1)?.outcome !== 'validated')) {
    throw new LabError('CONFLICT', 'A contribution was revised or became ineligible while the benchmark ran.');
  }
  const before = metrics(baseline), after = metrics(candidate);
  const gains: string[] = [], regressions: string[] = [];
  for (const metric of ['assessmentPrecision', 'assessmentRecall', 'exactDeadlines', 'assessmentWeightAccuracy', 'groupWeightAccuracy', 'groupingAccuracy', 'gradingSchemeAccuracy'] as const) {
    if (before[metric] == null && after[metric] == null) continue;
    if ((after[metric] ?? 0) > (before[metric] ?? 0)) gains.push(metric);
    if ((after[metric] ?? 0) < (before[metric] ?? 0)) regressions.push(metric);
  }
  for (const metric of ['incorrectDeadlineAssociations', 'unsupportedValues', 'inventedOrDuplicateRecords'] as const) {
    if (after[metric] < before[metric]) gains.push(metric);
    if (after[metric] > before[metric]) regressions.push(metric);
  }
  const byDocument = new Map(baseline.perDocument.map(d => [d.docId, d]));
  const regressedDocuments = candidate.perDocument.filter(d => {
    const previous = byDocument.get(d.docId)!;
    return d.missing > previous.missing || d.fabricated > previous.fabricated || d.fieldErrors > previous.fieldErrors ||
      d.deadlineCorrect < previous.deadlineCorrect || d.unsupported > previous.unsupported || previous.policyCorrect && !d.policyCorrect ||
      d.relationsChecked - d.relationsCorrect > previous.relationsChecked - previous.relationsCorrect;
  }).length;
  const passed = gains.length > 0 && !regressions.length && !regressedDocuments &&
    (after.assessmentF1 ?? 0) >= 0.9 && (after.exactDeadlines ?? 0) >= 0.85 && after.incorrectDeadlineAssociations === 0;
  const experiment: HumanExperiment = { id: candidate.id, at: now(), candidate: candidate.interpreter, baseline: baseline.id, aiOnly: options.aiOnly,
    ids, passed, gains, regressions, details, codeFingerprint: candidate.codeFingerprint,
    humanSeconds: used.reduce((n, d) => n + d.seconds, 0) };
  await updateHumanState(s => { s.experiments.push(experiment); });
  return { ...experiment, before, after, control: aiOnly && metrics(aiOnly), regressedDocuments, regressionRate: rate(regressedDocuments, after.syllabi) };
}

export async function recordHumanRelease(id: string, reference: string, deploy = false) {
  const note = z.string().trim().min(1).max(1000).parse(reference);
  const state = await readHumanState();
  const comparison = state.experiments.find(e => e.id === id);
  if (!comparison?.passed) throw new LabError('NOT_ALLOWED', 'Record a successful pilot comparison before incorporation.');
  if (deploy) {
    if (!comparison.incorporated || !comparison.candidate.startsWith('motion-production@')) throw new LabError('NOT_ALLOWED', 'Record incorporation and benchmark the production importer before recording deployment.');
    const version = comparison.candidate.slice('motion-production@'.length);
    const response = await fetch('http://127.0.0.1:3001/api/health', { signal: AbortSignal.timeout(4000) });
    if (!response.ok || response.headers.get(importerVersionHeader) !== version || comparison.codeFingerprint !== await sourceFingerprint()) {
      throw new LabError('CONFLICT', 'The current code and live importer version must match the benchmark receipt.');
    }
  }
  return updateHumanState(s => {
    const experiment = s.experiments.find(e => e.id === id)!;
    if (deploy) experiment.deployed = note;
    else experiment.incorporated = note;
    return experiment;
  });
}
