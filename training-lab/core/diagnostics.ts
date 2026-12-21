// Deep task diagnostics: per-class metrics, confusion pairs, institution and
// document-structure slices, calibration, abstention curves, and critical error rates.
import { readMeta } from './corpus';
import { latestDataset, readExamples, type DatasetExample } from './dataset';
import { predict, taskDefinitions } from './learn/predict';
import { classification, ratio, type ClassificationMetrics } from './metrics';
import { promotionGate } from './registry';
import type { SplitName, TaskName } from './schemas';
import { LabError } from './storage';
import { loadModel } from './train';

export interface AbstentionPoint {
  threshold: number;
  coverage: number;
  answered: number;
  abstained: number;
  accuracy: number | null;
  macroF1: number | null;
  criticalErrors: number;
}

export interface SliceMetric {
  key: string;
  examples: number;
  documents: number;
  accuracy: number;
  macroF1: number;
  baselineMacroF1: number;
}

export interface CriticalErrorSummary {
  total: number;
  breakdown: Record<string, number>;
  baselineTotal: number;
  baselineBreakdown: Record<string, number>;
}

export function countCriticalErrors(task: TaskName, gold: string[], predicted: string[]): { total: number; breakdown: Record<string, number> } {
  const b: Record<string, number> = {};
  const inc = (k: string) => { b[k] = (b[k] ?? 0) + 1; };
  for (let i = 0; i < gold.length; i++) {
    const g = gold[i], p = predicted[i];
    if (g === p) continue;
    if (task === 'date-role') {
      if (p === 'deadline' && g === 'other') inc('otherAsDeadline');
      else if (p === 'deadline' && g === 'release') inc('releaseAsDeadline');
      else if (p === 'deadline' && g === 'teaching-schedule') inc('scheduleAsDeadline');
      else if (g === 'deadline' && p !== 'deadline') inc('missedDeadline');
    } else if (task === 'assessment-type') {
      if (g === 'reject' && p !== 'reject') inc('fabricatedAssessment');
      else if (g !== 'reject' && p === 'reject') inc('missedAssessment');
    } else if (task === 'teaching-type') {
      if (g === 'reject' && p !== 'reject') inc('fabricatedTeaching');
      else if (g !== 'reject' && p === 'reject') inc('missedTeaching');
    } else if (task === 'completeness') {
      if (g === 'missing' && p === 'false-alarm') inc('missedGap');
      else if (g === 'false-alarm' && p === 'missing') inc('falseAlarm');
    } else if (task === 'reconciliation') {
      if (g === 'separate' && p === 'same-record') inc('falseMerge');
      else if (g === 'same-record' && p === 'separate') inc('missedDuplicate');
    } else if (task === 'grading-kind') {
      if (g === 'reject' && p !== 'reject') inc('fabricatedRule');
      else if (g !== 'reject' && p === 'reject') inc('missedRule');
    }
  }
  const total = Object.values(b).reduce((s, n) => s + n, 0);
  return { total, breakdown: b };
}

function structureSlice(task: TaskName, example: DatasetExample): string {
  const inp = example.input as Record<string, unknown>;
  if (task === 'date-role') return inp.isTable ? 'table' : 'prose';
  if (task === 'section-kind') return Number(inp.tableFraction ?? 0) > 0.25 ? 'table-heavy' : 'prose';
  return Number(inp.cellCount ?? 0) > 1 ? 'table' : 'prose';
}

export async function diagnoseModel(options: {
  task: TaskName;
  version: string;
  datasetVersion?: string;
  split?: SplitName;
  allowTest?: boolean;
}) {
  const split = options.split ?? 'validation';
  if (split === 'test' && !options.allowTest) {
    throw new LabError('TEST_SPLIT', 'The test split is held out. Pass --split test explicitly.');
  }
  const datasetVersion = options.datasetVersion ?? (await latestDataset()).version;
  const examples = (await readExamples(datasetVersion, options.task)).filter(e => e.split === split);
  if (!examples.length) throw new LabError('NO_EXAMPLES', `No ${options.task} examples in ${split} of ${datasetVersion}.`);

  const artifact = await loadModel(options.task, options.version);
  const classes = taskDefinitions[options.task].classes;
  const predictions = examples.map(e => predict(artifact, e.input));
  const gold = examples.map(e => e.label);
  const predicted = predictions.map(p => p.label);
  const baseline = examples.map(e => e.baseline);

  const modelMetrics: ClassificationMetrics = classification(gold, predicted, classes);
  const baselineMetrics: ClassificationMetrics = classification(gold, baseline, classes);

  // Calibration
  const bins = Array.from({ length: 10 }, (_, i) => ({ minimum: i / 10, count: 0, confidenceSum: 0, correct: 0 }));
  let brier = 0;
  let correctConfSum = 0, correctCount = 0, wrongConfSum = 0, wrongCount = 0;
  for (let i = 0; i < predictions.length; i++) {
    const p = predictions[i];
    const bin = bins[Math.min(9, Math.floor(p.confidence * 10))];
    bin.count++;
    bin.confidenceSum += p.confidence;
    if (p.label === gold[i]) { bin.correct++; correctConfSum += p.confidence; correctCount++; }
    else { wrongConfSum += p.confidence; wrongCount++; }
    for (const c of classes) brier += ((p.probabilities[c] ?? 0) - Number(c === gold[i])) ** 2;
  }
  const calibration = {
    brier: ratio(brier, examples.length),
    expectedCalibrationError: ratio(bins.reduce((s, b) => s + Math.abs(b.confidenceSum - b.correct), 0), examples.length),
    meanConfidenceCorrect: ratio(correctConfSum, correctCount),
    meanConfidenceWrong: ratio(wrongConfSum, wrongCount),
    temperature: artifact.calibration?.temperature ?? 1,
  };

  // Critical errors
  const critModel = countCriticalErrors(options.task, gold, predicted);
  const critBase = countCriticalErrors(options.task, gold, baseline);
  const criticalErrors: CriticalErrorSummary = {
    total: critModel.total,
    breakdown: critModel.breakdown,
    baselineTotal: critBase.total,
    baselineBreakdown: critBase.breakdown,
  };

  // Selective prediction / abstention curve
  const thresholds = [0, 0.5, 0.6, 0.7, 0.8, 0.9];
  const abstentionCurve: AbstentionPoint[] = thresholds.map(threshold => {
    const keptIdx = predictions.map((p, i) => p.confidence >= threshold ? i : -1).filter(i => i >= 0);
    const kGold = keptIdx.map(i => gold[i]);
    const kPred = keptIdx.map(i => predicted[i]);
    const cm = keptIdx.length ? classification(kGold, kPred, classes) : null;
    return {
      threshold,
      coverage: ratio(keptIdx.length, examples.length) ?? 0,
      answered: keptIdx.length,
      abstained: examples.length - keptIdx.length,
      accuracy: cm ? cm.accuracy : null,
      macroF1: cm ? cm.macroF1 : null,
      criticalErrors: keptIdx.length ? countCriticalErrors(options.task, kGold, kPred).total : 0,
    };
  });

  // Institution & structure slices
  const instCache = new Map<string, string>();
  for (const docId of new Set(examples.map(e => e.docId))) {
    const meta = await readMeta(docId).catch(() => undefined);
    instCache.set(docId, meta?.institution?.value ?? 'unknown');
  }

  const computeSlices = (keyFn: (e: DatasetExample) => string): SliceMetric[] => {
    const groups = new Map<string, number[]>();
    examples.forEach((e, i) => {
      const k = keyFn(e);
      let list = groups.get(k);
      if (!list) { list = []; groups.set(k, list); }
      list.push(i);
    });
    return [...groups.entries()].map(([key, idxs]) => {
      const sg = idxs.map(i => gold[i]), sp = idxs.map(i => predicted[i]), sb = idxs.map(i => baseline[i]);
      const mm = classification(sg, sp, classes);
      const bm = classification(sg, sb, classes);
      return {
        key,
        examples: idxs.length,
        documents: new Set(idxs.map(i => examples[i].docId)).size,
        accuracy: mm.accuracy,
        macroF1: mm.macroF1,
        baselineMacroF1: bm.macroF1,
      };
    }).sort((a, b) => b.examples - a.examples || a.key.localeCompare(b.key));
  };

  const byInstitution = computeSlices(e => instCache.get(e.docId) ?? 'unknown');
  const byStructure = computeSlices(e => structureSlice(options.task, e));

  // Top confusion pairs with representative examples
  const pairMap = new Map<string, { gold: string; predicted: string; count: number; samples: { id: string; confidence: number; baseline: string; snippet: string }[] }>();
  for (let i = 0; i < examples.length; i++) {
    if (gold[i] === predicted[i]) continue;
    const key = `${gold[i]}->${predicted[i]}`;
    let entry = pairMap.get(key);
    if (!entry) { entry = { gold: gold[i], predicted: predicted[i], count: 0, samples: [] }; pairMap.set(key, entry); }
    entry.count++;
    if (entry.samples.length < 4) {
      const inp = examples[i].input as { text?: string; heading?: string; anchors?: string[]; title?: string };
      const snippet = (inp.title ?? inp.text ?? inp.heading ?? inp.anchors?.[0] ?? '').replace(/\s+/g, ' ').slice(0, 140);
      entry.samples.push({ id: examples[i].id, confidence: Math.round(predictions[i].confidence * 1000) / 1000, baseline: baseline[i], snippet });
    }
  }
  const topConfusions = [...pairMap.values()].sort((a, b) => b.count - a.count).slice(0, 12);

  const gate = split === 'validation' ? await promotionGate(options.task, options.version, datasetVersion) : null;

  return {
    task: options.task,
    model: options.version,
    datasetVersion,
    split,
    documents: new Set(examples.map(e => e.docId)).size,
    examples: examples.length,
    modelMetrics,
    baselineMetrics,
    calibration,
    criticalErrors,
    abstentionCurve,
    byInstitution,
    byStructure,
    topConfusions,
    gate,
  };
}
