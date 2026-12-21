// Consolidated Training Lab visibility & AI-agent briefing read model.
// Clearly separates corpus size, annotation history, verified annotations,
// dataset training examples, model versions, champions, experiments, and
// actionable next training targets without mutating the store.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { facets, listDocIds, listDocuments, readAnnotation } from './corpus';
import { readDedupeReport } from './dedupe';
import { listDatasets, type DatasetManifest } from './dataset';
import { listRuns } from './evaluate';
import { listExperiments, type ExperimentRecord } from './experiments';
import { taskDefinitions } from './learn/predict';
import { queueStatus } from './queue';
import { listModels, promotionGate } from './registry';
import { verificationOf } from './review';
import { tasks, type SplitName, type TaskName } from './schemas';
import { checkSplits, readSplits } from './splits';
import { DEFAULT_LAB_DIR, docDir, isDefaultLabDir, labDir } from './storage';

const MIN_TRAIN_PER_CLASS = 15;
const MIN_VAL_PER_CLASS = 5;

export interface UnderrepresentedClass {
  label: string;
  trainCount: number;
  validationCount: number;
  testCount: number;
  reason: string;
}

export interface TaskProgressionPoint {
  version: string;
  trainedAt: string;
  datasetVersion: string;
  macroF1: number | null;
  baselineMacroF1: number | null;
  accuracy: number | null;
  isChampion: boolean;
  stale: boolean;
}

export interface TaskOverview {
  task: TaskName;
  champion: string | null;
  championMetrics: {
    version: string;
    macroF1: number | null;
    baselineMacroF1: number | null;
    lift: number | null;
    accuracy: number | null;
    datasetVersion: string;
    trainedAt: string;
    stale: boolean;
  } | null;
  latestModel: {
    version: string;
    macroF1: number | null;
    baselineMacroF1: number | null;
    lift: number | null;
    accuracy: number | null;
    datasetVersion: string;
    trainedAt: string;
    stale: boolean;
  } | null;
  modelCount: number;
  examples: { train: number; validation: number; test: number; total: number };
  classCounts: { train: Record<string, number>; validation: Record<string, number>; test: Record<string, number> };
  underrepresentedClasses: UnderrepresentedClass[];
  promotionStatus: 'champion' | 'eligible' | 'rejected' | 'no-model';
  gateChecks: { check: string; passed: boolean; detail: string }[];
  rejectionReasons: string[];
  progression: TaskProgressionPoint[];
}

export interface TrainingRecommendation {
  priority: 'high' | 'medium' | 'low';
  category: 'promotion-blocker' | 'underrepresented-class' | 'unreviewed-corpus' | 'no-model';
  task?: TaskName;
  summary: string;
  detail: string;
  suggestedCommand?: string;
}

function sumCounts(byLabel: Record<string, number> | undefined): number {
  if (!byLabel) return 0;
  let total = 0;
  for (const n of Object.values(byLabel)) total += n;
  return total;
}

function datasetSplitTotals(manifest: DatasetManifest) {
  let train = 0, validation = 0, test = 0;
  const byTask = {} as Record<TaskName, { train: number; validation: number; test: number }>;
  for (const t of tasks) {
    const tr = sumCounts(manifest.counts[t]?.train);
    const va = sumCounts(manifest.counts[t]?.validation);
    const te = sumCounts(manifest.counts[t]?.test);
    train += tr; validation += va; test += te;
    byTask[t] = { train: tr, validation: va, test: te };
  }
  return { train, validation, test, total: train + validation + test, byTask };
}

async function countLogLines(docId: string): Promise<number> {
  try {
    const text = await readFile(join(docDir(docId), 'annotation.log.jsonl'), 'utf8');
    if (!text) return 0;
    let count = 0;
    for (const line of text.split('\n')) {
      if (line.trim()) count++;
    }
    return count;
  } catch {
    return 0;
  }
}

async function collectAnnotationMetrics(docIds: string[]) {
  let totalLogEntries = 0;
  let documentsWithHistory = 0;
  let verifiedRecords = 0;
  let verifiedDateMentions = 0;
  let verifiedSections = 0;
  let verifiedSemanticItems = 0;

  // Process in bounded concurrent batches to stay fast without exhausting file descriptors.
  const BATCH = 48;
  for (let i = 0; i < docIds.length; i += BATCH) {
    const slice = docIds.slice(i, i + BATCH);
    const results = await Promise.all(slice.map(async id => {
      const [lines, ann] = await Promise.all([countLogLines(id), readAnnotation(id).catch(() => undefined)]);
      let vRec = 0, vDate = 0, vSec = 0, vSem = 0;
      if (ann) {
        for (const r of ann.records) {
          if (r.deleted) continue;
          const v = verificationOf(r);
          if (v === 'verified' || v === 'independently-validated') vRec++;
        }
        for (const d of ann.dateMentions ?? []) {
          if (d.verifiedBy.length > 0) vDate++;
        }
        for (const s of ann.sections ?? []) {
          if (s.verifiedBy.length > 0) vSec++;
        }
        for (const item of ann.semantics ?? []) {
          if (item.verifiedBy.length > 0) vSem++;
        }
      }
      return { lines, vRec, vDate, vSec, vSem };
    }));
    for (const r of results) {
      totalLogEntries += r.lines;
      if (r.lines > 0) documentsWithHistory++;
      verifiedRecords += r.vRec;
      verifiedDateMentions += r.vDate;
      verifiedSections += r.vSec;
      verifiedSemanticItems += r.vSem;
    }
  }

  return {
    totalLogEntries,
    documentsWithHistory,
    verifiedRecords,
    verifiedDateMentions,
    verifiedSections,
    verifiedSemanticItems,
    totalVerifiedAnnotations: verifiedRecords + verifiedDateMentions + verifiedSections + verifiedSemanticItems,
  };
}

export async function trainingOverview() {
  const [documents, docIds, queue, datasets, modelList, experiments, splits, splitCheck, dedupe, runs] = await Promise.all([
    listDocuments(),
    listDocIds(),
    queueStatus(),
    listDatasets(),
    listModels(),
    listExperiments(),
    readSplits(),
    checkSplits(),
    readDedupeReport(),
    listRuns(),
  ]);

  const annotations = await collectAnnotationMetrics(docIds);
  const byStatus = facets(documents).status;
  const redundantSet = new Set(dedupe?.redundantDocIds ?? []);
  const excludedSet = new Set(splitCheck.excluded);

  const reviewedCount = (byStatus.complete ?? 0) + (byStatus['in-progress'] ?? 0) + (byStatus.flagged ?? 0);
  const unreviewedCount = (byStatus.unreviewed ?? 0) + (byStatus['not-interpreted'] ?? 0);

  const unreviewedBySplit: Record<SplitName | 'unassigned', number> = { train: 0, validation: 0, test: 0, unassigned: 0 };
  const reviewedBySplit: Record<SplitName | 'unassigned', number> = { train: 0, validation: 0, test: 0, unassigned: 0 };
  let usableUnreviewedTrain = 0;
  let usableUnreviewedValidation = 0;

  for (const doc of documents) {
    const groupId = splits.docGroup[doc.docId];
    const split: SplitName | 'unassigned' = groupId && splits.groups[groupId] ? splits.groups[groupId].split : 'unassigned';
    const isReviewed = doc.status === 'complete' || doc.status === 'in-progress' || doc.status === 'flagged';
    if (isReviewed) reviewedBySplit[split]++;
    else {
      unreviewedBySplit[split]++;
      if (!redundantSet.has(doc.docId) && !excludedSet.has(doc.docId) && doc.hasText !== false && doc.status !== 'not-interpreted') {
        if (split === 'train') usableUnreviewedTrain++;
        else if (split === 'validation') usableUnreviewedValidation++;
      }
    }
  }

  // Chronological dataset growth (oldest -> newest)
  const chronologicalDatasets = [...datasets].reverse();
  const datasetGrowth = chronologicalDatasets.map(ds => {
    const totals = datasetSplitTotals(ds);
    return {
      version: ds.version,
      createdAt: ds.createdAt,
      documents: ds.documents.length,
      usableForDocumentEval: ds.documents.filter(d => d.usableForDocumentEval).length,
      trainExamples: totals.train,
      validationExamples: totals.validation,
      testExamples: totals.test,
      totalExamples: totals.total,
      byTask: totals.byTask,
    };
  });

  const latest = datasets[0] ?? null;
  const latestTotals = latest ? datasetSplitTotals(latest) : { train: 0, validation: 0, test: 0, total: 0, byTask: {} as Record<TaskName, { train: number; validation: number; test: number }> };

  // Per-task model summaries, progression, class coverage, and live promotion gate status
  const taskSummaries: TaskOverview[] = await Promise.all(tasks.map(async task => {
    const taskModels = modelList.models.filter(m => m.task === task);
    const chronologicalModels = [...taskModels].sort((a, b) => a.trainedAt.localeCompare(b.trainedAt));
    const champVersion = modelList.champions[task] ?? null;
    const champModel = champVersion ? taskModels.find(m => m.version === champVersion) : undefined;
    const latestModel = taskModels[0]; // listModels sorts newest-first

    const trainCounts = latest?.counts[task]?.train ?? {};
    const valCounts = latest?.counts[task]?.validation ?? {};
    const testCounts = latest?.counts[task]?.test ?? {};
    const expectedClasses = taskDefinitions[task].classes;
    const underrepresentedClasses: UnderrepresentedClass[] = [];
    for (const label of expectedClasses) {
      const tr = trainCounts[label] ?? 0;
      const va = valCounts[label] ?? 0;
      const te = testCounts[label] ?? 0;
      if (tr === 0) underrepresentedClasses.push({ label, trainCount: tr, validationCount: va, testCount: te, reason: 'No training examples yet' });
      else if (tr < MIN_TRAIN_PER_CLASS || va < MIN_VAL_PER_CLASS) {
        const parts: string[] = [];
        if (tr < MIN_TRAIN_PER_CLASS) parts.push(`${tr} train (<${MIN_TRAIN_PER_CLASS})`);
        if (va < MIN_VAL_PER_CLASS) parts.push(`${va} val (<${MIN_VAL_PER_CLASS})`);
        underrepresentedClasses.push({ label, trainCount: tr, validationCount: va, testCount: te, reason: parts.join(', ') });
      }
    }

    let promotionStatus: TaskOverview['promotionStatus'] = 'no-model';
    let gateChecks: { check: string; passed: boolean; detail: string }[] = [];
    let rejectionReasons: string[] = [];

    if (champVersion) {
      promotionStatus = 'champion';
    } else if (latestModel && latest) {
      try {
        const gate = await promotionGate(task, latestModel.version, latest.version);
        gateChecks = gate.checks;
        if (gate.passed) {
          promotionStatus = 'eligible';
        } else {
          promotionStatus = 'rejected';
          rejectionReasons = gate.checks.filter(c => !c.passed).map(c => `${c.check}: ${c.detail}`);
        }
      } catch (err) {
        promotionStatus = 'rejected';
        rejectionReasons = [(err as Error).message];
      }
    } else if (latestModel) {
      promotionStatus = 'rejected';
      rejectionReasons = ['No dataset snapshot available to evaluate promotion gate'];
    }

    const lift = (m?: { validationMacroF1: number | null; baselineMacroF1: number | null }) =>
      m && m.validationMacroF1 !== null && m.baselineMacroF1 !== null
        ? Number((m.validationMacroF1 - m.baselineMacroF1).toFixed(4))
        : null;

    return {
      task,
      champion: champVersion,
      championMetrics: champModel ? {
        version: champModel.version,
        macroF1: champModel.validationMacroF1,
        baselineMacroF1: champModel.baselineMacroF1,
        lift: lift(champModel),
        accuracy: champModel.validationAccuracy,
        datasetVersion: champModel.datasetVersion,
        trainedAt: champModel.trainedAt,
        stale: champModel.stale,
      } : null,
      latestModel: latestModel ? {
        version: latestModel.version,
        macroF1: latestModel.validationMacroF1,
        baselineMacroF1: latestModel.baselineMacroF1,
        lift: lift(latestModel),
        accuracy: latestModel.validationAccuracy,
        datasetVersion: latestModel.datasetVersion,
        trainedAt: latestModel.trainedAt,
        stale: latestModel.stale,
      } : null,
      modelCount: taskModels.length,
      examples: {
        train: sumCounts(trainCounts),
        validation: sumCounts(valCounts),
        test: sumCounts(testCounts),
        total: sumCounts(trainCounts) + sumCounts(valCounts) + sumCounts(testCounts),
      },
      classCounts: { train: trainCounts, validation: valCounts, test: testCounts },
      underrepresentedClasses,
      promotionStatus,
      gateChecks,
      rejectionReasons,
      progression: chronologicalModels.map(m => ({
        version: m.version,
        trainedAt: m.trainedAt,
        datasetVersion: m.datasetVersion,
        macroF1: m.validationMacroF1,
        baselineMacroF1: m.baselineMacroF1,
        accuracy: m.validationAccuracy,
        isChampion: m.champion,
        stale: m.stale,
      })),
    };
  }));

  // Build actionable, evidence-grounded recommendations for ongoing AI-led training
  const recommendations: TrainingRecommendation[] = [];
  for (const t of taskSummaries) {
    if (t.promotionStatus === 'rejected') {
      const targetLabels = t.underrepresentedClasses.slice(0, 3).map(u => u.label);
      recommendations.push({
        priority: 'high',
        category: 'promotion-blocker',
        task: t.task,
        summary: `${t.task}: no champion yet (${t.latestModel ? `latest F1 ${(t.latestModel.macroF1 ?? 0).toFixed(3)} vs base ${(t.latestModel.baselineMacroF1 ?? 0).toFixed(3)}` : 'untrained'})`,
        detail: t.rejectionReasons.join(' | ') || 'Promotion gate not passed.',
        suggestedCommand: `npm run lab -- focus --task ${t.task} --split train${targetLabels.length ? ` --target ${targetLabels.join(',')}` : ''} --limit 25 --json`,
      });
    } else if (t.promotionStatus === 'no-model') {
      recommendations.push({
        priority: 'high',
        category: 'no-model',
        task: t.task,
        summary: `${t.task}: no trained model artifacts yet`,
        detail: `${t.examples.train} train / ${t.examples.validation} validation examples available.`,
        suggestedCommand: `npm run lab -- focus --task ${t.task} --split train --limit 25 --json`,
      });
    }
    if (t.underrepresentedClasses.length > 0 && t.promotionStatus === 'champion') {
      const labels = t.underrepresentedClasses.map(u => `${u.label} (${u.reason})`);
      recommendations.push({
        priority: 'medium',
        category: 'underrepresented-class',
        task: t.task,
        summary: `${t.task}: underrepresented classes (${t.underrepresentedClasses.map(u => u.label).join(', ')})`,
        detail: labels.join('; '),
        suggestedCommand: `npm run lab -- focus --task ${t.task} --split train --target ${t.underrepresentedClasses.slice(0, 3).map(u => u.label).join(',')} --limit 20 --json`,
      });
    }
  }
  if (usableUnreviewedTrain > 0) {
    recommendations.push({
      priority: 'low',
      category: 'unreviewed-corpus',
      summary: `${usableUnreviewedTrain} unreviewed unique training documents available`,
      detail: `${usableUnreviewedTrain} train and ${usableUnreviewedValidation} validation documents remain unreviewed (excluding ${redundantSet.size} redundant clones, ${excludedSet.size} cross-split exclusions, and ${splitCheck.counts.test} locked test documents).`,
      suggestedCommand: 'npm run lab -- next --json',
    });
  }

  const testPeeks = runs.reduce((max, r) => Math.max(max, typeof r.testPeeks === 'number' ? r.testPeeks : 0), 0);
  const championCount = taskSummaries.filter(t => t.champion !== null).length;

  return {
    store: {
      path: labDir(),
      canonicalDefault: resolve(DEFAULT_LAB_DIR),
      isCanonicalDefault: isDefaultLabDir(),
      isolatedFromProduction: true,
    },
    corpus: {
      totalDocuments: documents.length,
      uniqueSyllabi: dedupe ? dedupe.canonicalDocumentCount : documents.length,
      redundantClones: dedupe ? dedupe.redundantDocumentCount : 0,
      dedupeCached: Boolean(dedupe),
      reviewedDocuments: reviewedCount,
      unreviewedDocuments: unreviewedCount,
      byStatus,
      reviewedBySplit,
      unreviewedBySplit,
      usableUnreviewed: { train: usableUnreviewedTrain, validation: usableUnreviewedValidation },
      splits: {
        ...splitCheck.counts,
        leaks: splitCheck.leaks.length,
        excludedCrossSplit: splitCheck.excluded.length,
      },
      queue,
    },
    annotations,
    datasets: {
      count: datasets.length,
      latest: latest ? {
        version: latest.version,
        createdAt: latest.createdAt,
        documents: latest.documents.length,
        usableForDocumentEval: latest.documents.filter(d => d.usableForDocumentEval).length,
        trainExamples: latestTotals.train,
        validationExamples: latestTotals.validation,
        testExamples: latestTotals.test,
        totalExamples: latestTotals.total,
        actorMix: latest.actorMix,
        verificationMix: latest.verificationMix,
      } : null,
      growth: datasetGrowth,
    },
    models: {
      totalArtifacts: modelList.models.length,
      championCount,
      totalTasks: tasks.length,
      champions: modelList.champions,
      tasks: taskSummaries,
    },
    experiments: {
      total: experiments.length,
      kept: experiments.filter(e => e.outcome === 'kept').length,
      reverted: experiments.filter(e => e.outcome === 'reverted').length,
      inconclusive: experiments.filter(e => e.outcome === 'inconclusive').length,
      baseline: experiments.filter(e => e.outcome === 'baseline').length,
      items: experiments as ExperimentRecord[],
    },
    evaluationDiscipline: {
      totalRuns: runs.length,
      testPeeks,
    },
    recommendations,
  };
}
