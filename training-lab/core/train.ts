// Reproducible training: fit on the train split with grouped document-level CV
// (when enough training documents exist) or validation selection, calibrate
// probabilities via out-of-fold temperature scaling, and save a content-hashed artifact.
import { join } from 'node:path';
import { latestDataset, readExamples, type DatasetExample } from './dataset';
import { evaluationOnlySource, readMeta } from './corpus';
import { classification, type ClassificationMetrics } from './metrics';
import { featurize, FEATURE_SPEC, taskDefinitions, type ModelArtifact } from './learn/predict';
import { fitVectorizer, transform, vectorDimension } from './learn/tfidf';
import {
  calibrateTemperature, rawScores, softmaxScores, trainLogistic,
  type ClassWeightMode, type ModelArchitecture,
} from './learn/logistic';
import { trainStump } from './learn/stump';
import { semanticTasks } from './semanticSchema';
import { LAB_SCHEMA_VERSION, type TaskName } from './schemas';
import { LabError, codeCommit, exists, labPath, now, readJson, safeId, sha256, stableHash, withLock, writeJson } from './storage';

export interface TrainOptions {
  task: TaskName;
  datasetVersion?: string;
  grid?: number[];
  epochs?: number;
  learningRate?: number;
  minDf?: number;
  classWeight?: ClassWeightMode | 'auto';
  architecture?: ModelArchitecture | 'auto';
  selection?: 'grouped-cv' | 'validation' | 'auto';
  calibrate?: boolean;
  fieldWeighted?: boolean;
  numericWeight?: number;
  seed?: number;
  onProgress?: (event: { stage: string; detail?: string; percent: number }) => void;
  /** Reproduction runs train without saving or registering. */
  dryRun?: boolean;
}
export interface TrainResult { artifact: ModelArtifact; metrics: ModelMetrics; reused: boolean; path?: string }
export interface ModelMetrics {
  validation: { model: ClassificationMetrics; baseline: ClassificationMetrics; decisionStump?: ClassificationMetrics } | null;
  train: ClassificationMetrics;
  cvMacroF1?: number | null;
  datasetVersion: string;
  seconds: number;
}

export const modelDir = (task: TaskName, version: string) => labPath('models', task, safeId(version));

export async function restrictedFitSources(datasetVersion: string, task: TaskName, examples?: DatasetExample[]) {
  const rows = examples ?? await readExamples(datasetVersion, task);
  const ids = [...new Set(rows.filter(example => example.split === 'train').map(example => example.docId))];
  const checked = await Promise.all(ids.map(async id => {
    try { return evaluationOnlySource(await readMeta(id)); }
    catch (error) {
      if (error instanceof LabError && error.code === 'NOT_FOUND') return false;
      throw error;
    }
  }));
  return checked.filter(Boolean).length;
}

export function predictLabels(artifact: ModelArtifact, examples: DatasetExample[]) {
  const temp = artifact.calibration?.temperature ?? 1;
  return examples.map(e => {
    const probs = softmaxScores(artifact.model, transform(artifact.vectorizer, featurize(artifact.task, e.input)), temp);
    let best = 0;
    probs.forEach((p, k) => { if (p > probs[best]) best = k; });
    return artifact.model.classes[best];
  });
}

/** Deterministic document-grouped K-fold assignment so no document spans train/val in CV. */
function groupedFolds(examples: DatasetExample[], k: number, seed: number): number[] {
  const docs = [...new Set(examples.map(e => e.docId))]
    .sort((a, b) => sha256(`${seed}:${a}`).localeCompare(sha256(`${seed}:${b}`)));
  const docCounts = new Map<string, number>();
  for (const e of examples) docCounts.set(e.docId, (docCounts.get(e.docId) ?? 0) + 1);
  // Sort by count descending for balanced fold sizes, tie-break by seeded hash
  docs.sort((a, b) => (docCounts.get(b)! - docCounts.get(a)!) || sha256(`${seed}:${a}`).localeCompare(sha256(`${seed}:${b}`)));
  const foldSizes = new Array(k).fill(0);
  const docFold = new Map<string, number>();
  for (const d of docs) {
    let bestFold = 0;
    for (let f = 1; f < k; f++) if (foldSizes[f] < foldSizes[bestFold]) bestFold = f;
    docFold.set(d, bestFold);
    foldSizes[bestFold] += docCounts.get(d)!;
  }
  return examples.map(e => docFold.get(e.docId)!);
}

export async function train(options: TrainOptions): Promise<TrainResult> {
  const started = Date.now();
  const task = options.task;
  const definition = taskDefinitions[task];
  if (!definition) throw new LabError('INVALID_INPUT', `Unknown task ${task}.`);
  const datasetVersion = options.datasetVersion ?? (await latestDataset()).version;
  const progress = options.onProgress ?? (() => undefined);
  progress({ stage: 'load', detail: datasetVersion, percent: 2 });

  const all = await readExamples(datasetVersion, task);
  const restricted = await restrictedFitSources(datasetVersion, task, all);
  if (restricted) throw new LabError('SOURCE_SCOPE', `${restricted} fitting outlines in ${datasetVersion} permit evaluation only. Build a fresh dataset before training.`);
  const trainSet = all.filter(e => e.split === 'train');
  const validation = all.filter(e => e.split === 'validation');
  const classes = definition.classes.filter(c => trainSet.some(e => e.label === c));
  if (trainSet.length < 10 || classes.length < 2) {
    throw new LabError('INSUFFICIENT_DATA', `Task ${task} has ${trainSet.length} training examples across ${classes.length} label(s) in ${datasetVersion}. Review more documents (need at least 10 examples and 2 labels).`);
  }

  const epochs = options.epochs ?? 250;
  const learningRate = options.learningRate ?? 0.05;
  const minDf = options.minDf ?? (trainSet.length < 80 ? 1 : 2);
  const numericWeight = options.numericWeight ?? 0.5;
  const grid = options.grid ?? [0.3, 1, 3, 10, 30];
  const seed = options.seed ?? 1507;
  const useFieldWeights = options.fieldWeighted !== false;
  const fieldWeights = useFieldWeights ? definition.fieldWeights : undefined;

  const architectures: ModelArchitecture[] = !options.architecture || options.architecture === 'auto'
    ? ['logistic', 'linear-svm']
    : [options.architecture];
  const classWeights: ClassWeightMode[] = !options.classWeight || options.classWeight === 'auto'
    ? ['sqrt-balanced', 'balanced', 'none']
    : [options.classWeight];

  const distinctTrainDocs = new Set(trainSet.map(e => e.docId)).size;
  const selectionMode: 'grouped-cv' | 'validation' =
    options.selection === 'validation' ? 'validation'
      : options.selection === 'grouped-cv' ? (distinctTrainDocs >= 4 ? 'grouped-cv' : 'validation')
      : (distinctTrainDocs >= 5 && trainSet.length >= 25 ? 'grouped-cv' : 'validation');
  const doCalibrate = options.calibrate !== false && distinctTrainDocs >= 5 && trainSet.length >= 25;

  const trainFeatures = trainSet.map(e => featurize(task, e.input));
  const vectorizer = fitVectorizer(trainFeatures, definition.numeric, minDf, numericWeight, fieldWeights);
  const xs = trainFeatures.map(f => transform(vectorizer, f));
  const ys = trainSet.map(e => classes.indexOf(e.label));
  const dim = vectorDimension(vectorizer);
  const semantic = (semanticTasks as readonly string[]).includes(task);
  const stump = semantic && validation.length ? trainStump(xs, ys, classes) : undefined;
  progress({ stage: 'features', detail: `${trainSet.length} train (${distinctTrainDocs} docs) / ${validation.length} val, ${dim} features, select=${selectionMode}`, percent: 8 });

  const combos: { architecture: ModelArchitecture; classWeight: ClassWeightMode; C: number }[] = [];
  for (const architecture of architectures) {
    for (const classWeight of classWeights) {
      for (const C of grid) combos.push({ architecture, classWeight, C });
    }
  }

  const candidateScores: { architecture: ModelArchitecture; classWeight: ClassWeightMode; C: number; score: number; oofLogits?: number[][] }[] = [];

  if (selectionMode === 'grouped-cv') {
    const numFolds = Math.min(5, distinctTrainDocs);
    const foldOf = groupedFolds(trainSet, numFolds, seed);
    // Precompute fold vectorizers once (major speedup and leak-free IDF per fold!)
    const foldData = Array.from({ length: numFolds }, (_, f) => {
      const trIdx: number[] = [], vaIdx: number[] = [];
      foldOf.forEach((assigned, i) => (assigned === f ? vaIdx : trIdx).push(i));
      const fv = fitVectorizer(trIdx.map(i => trainFeatures[i]), definition.numeric, minDf, numericWeight, fieldWeights);
      return {
        trIdx, vaIdx,
        trXs: trIdx.map(i => transform(fv, trainFeatures[i])),
        trYs: trIdx.map(i => ys[i]),
        vaXs: vaIdx.map(i => transform(fv, trainFeatures[i])),
        dim: vectorDimension(fv),
      };
    });

    const cvEpochs = Math.min(epochs, 180);
    for (const [idx, combo] of combos.entries()) {
      const oofPreds = new Array<string>(trainSet.length);
      const oofLogits = new Array<number[]>(trainSet.length);
      for (let f = 0; f < numFolds; f++) {
        const fd = foldData[f];
        const m = trainLogistic(fd.trXs, fd.trYs, classes, fd.dim, {
          C: combo.C, epochs: cvEpochs, learningRate, classWeight: combo.classWeight, architecture: combo.architecture,
        });
        for (let j = 0; j < fd.vaIdx.length; j++) {
          const i = fd.vaIdx[j];
          const logits = rawScores(m, fd.vaXs[j]);
          oofLogits[i] = logits;
          let best = 0;
          for (let k = 1; k < logits.length; k++) if (logits[k] > logits[best]) best = k;
          oofPreds[i] = classes[best];
        }
      }
      const cvMetrics = classification(trainSet.map(e => e.label), oofPreds, definition.classes);
      candidateScores.push({ ...combo, score: cvMetrics.macroF1, oofLogits });
      if ((idx + 1) % 4 === 0 || idx === combos.length - 1) {
        progress({
          stage: 'cv',
          detail: `${idx + 1}/${combos.length} (${combo.architecture}/${combo.classWeight}/C=${combo.C} cvF1=${cvMetrics.macroF1.toFixed(4)})`,
          percent: Math.round(10 + 70 * (idx + 1) / combos.length),
        });
      }
    }
  } else {
    // Fallback to validation-set selection (for tiny datasets / unit tests)
    const valFeatures = validation.map(e => transform(vectorizer, featurize(task, e.input)));
    for (const [idx, combo] of combos.entries()) {
      const m = trainLogistic(xs, ys, classes, dim, {
        C: combo.C, epochs, learningRate, classWeight: combo.classWeight, architecture: combo.architecture,
      });
      const preds = valFeatures.map(x => {
        const logits = rawScores(m, x);
        let best = 0;
        for (let k = 1; k < logits.length; k++) if (logits[k] > logits[best]) best = k;
        return classes[best];
      });
      const score = validation.length ? classification(validation.map(e => e.label), preds, definition.classes).macroF1 : (combo.C === 1 ? 1 : 0);
      candidateScores.push({ ...combo, score });
      progress({
        stage: 'train',
        detail: `${combo.architecture}/${combo.classWeight}/C=${combo.C} valF1=${score.toFixed(4)}`,
        percent: Math.round(10 + 70 * (idx + 1) / combos.length),
      });
    }
  }

  // Pick highest score; tie-break by stronger regularization (smaller C), then logistic, then sqrt-balanced.
  const cwRank: Record<ClassWeightMode, number> = { 'sqrt-balanced': 0, balanced: 1, none: 2 };
  const best = [...candidateScores].sort((a, b) =>
    b.score - a.score
    || a.C - b.C
    || (a.architecture === b.architecture ? 0 : a.architecture === 'logistic' ? -1 : 1)
    || cwRank[a.classWeight] - cwRank[b.classWeight],
  )[0];

  // Fit final model on 100% of train split with winning hyperparameters
  const finalModel = trainLogistic(xs, ys, classes, dim, {
    C: best.C, epochs, learningRate, classWeight: best.classWeight, architecture: best.architecture,
    onEpoch: (epoch, loss) => {
      if (epoch % 50 === 0 || epoch === epochs) {
        progress({ stage: 'final', detail: `${best.architecture}/${best.classWeight}/C=${best.C} epoch ${epoch}/${epochs} loss ${loss.toFixed(4)}`, percent: Math.round(82 + 12 * epoch / epochs) });
      }
    },
  });

  // Fit deterministic post-hoc temperature on out-of-fold logits (no validation leakage!)
  let temperature = 1;
  let calMethod: 'oof-temperature' | 'none' = 'none';
  if (doCalibrate) {
    let oofLogits = best.oofLogits;
    if (!oofLogits) {
      const numFolds = Math.min(5, distinctTrainDocs);
      const foldOf = groupedFolds(trainSet, numFolds, seed);
      oofLogits = new Array<number[]>(trainSet.length);
      for (let f = 0; f < numFolds; f++) {
        const trIdx: number[] = [], vaIdx: number[] = [];
        foldOf.forEach((assigned, i) => (assigned === f ? vaIdx : trIdx).push(i));
        const fv = fitVectorizer(trIdx.map(i => trainFeatures[i]), definition.numeric, minDf, numericWeight, fieldWeights);
        const m = trainLogistic(trIdx.map(i => transform(fv, trainFeatures[i])), trIdx.map(i => ys[i]), classes, vectorDimension(fv), {
          C: best.C, epochs: Math.min(epochs, 180), learningRate, classWeight: best.classWeight, architecture: best.architecture,
        });
        for (const i of vaIdx) oofLogits[i] = rawScores(m, transform(fv, trainFeatures[i]));
      }
    }
    temperature = calibrateTemperature(oofLogits, ys);
    calMethod = 'oof-temperature';
  }

  const hyper = {
    C: best.C, epochs, learningRate, minDf,
    classWeight: best.classWeight, numericWeight, architecture: best.architecture,
  };
  const calibration = { temperature, method: calMethod };
  const weightsHash = stableHash({ vectorizer, model: finalModel, calibration, featureSpec: FEATURE_SPEC[task] });

  const cScores: Record<string, number> = {};
  for (const c of candidateScores) {
    if (c.architecture === best.architecture && c.classWeight === best.classWeight) cScores[String(c.C)] = c.score;
  }

  const artifact: ModelArtifact = {
    schemaVersion: LAB_SCHEMA_VERSION,
    kind: 'motion-training-lab-model',
    task,
    modelVersion: `${task}-${stableHash({ weightsHash, datasetVersion, hyper, grid, seed, selectionMode }).slice(0, 10)}`,
    featureSpec: FEATURE_SPEC[task],
    vectorizer,
    model: finalModel,
    architecture: best.architecture,
    calibration,
    hyperparameters: hyper,
    selection: {
      grid,
      validationMacroF1: cScores,
      method: selectionMode,
      candidates: candidateScores.map(({ oofLogits: _o, ...rest }) => rest),
    },
    seed,
    datasetVersion,
    trainedAt: now(),
    codeCommit: codeCommit(),
    trainCounts: Object.fromEntries(classes.map(c => [c, trainSet.filter(e => e.label === c).length])),
    weightsHash,
  };

  const metrics: ModelMetrics = {
    datasetVersion,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    cvMacroF1: selectionMode === 'grouped-cv' ? best.score : null,
    train: classification(trainSet.map(e => e.label), predictLabels(artifact, trainSet), definition.classes),
    validation: validation.length ? {
      model: classification(validation.map(e => e.label), predictLabels(artifact, validation), definition.classes),
      baseline: classification(validation.map(e => e.label), validation.map(e => e.baseline), definition.classes),
      ...(stump ? { decisionStump: classification(validation.map(e => e.label), validation.map(e => stump(transform(vectorizer, featurize(task, e.input)))), definition.classes) } : {}),
    } : null,
  };

  progress({ stage: 'save', detail: artifact.modelVersion, percent: 95 });
  if (options.dryRun) return { artifact, metrics, reused: false };
  return withLock(async () => {
    const dir = modelDir(task, artifact.modelVersion);
    if (await exists(join(dir, 'model.json'))) {
      const saved = await readJson<ModelArtifact>(join(dir, 'model.json'));
      saved.selection = artifact.selection;
      await writeJson(join(dir, 'model.json'), saved);
      await writeJson(join(dir, 'metrics.json'), metrics);
      progress({ stage: 'done', detail: `${artifact.modelVersion} (identical model already saved; metrics refreshed)`, percent: 100 });
      return { artifact: saved, metrics, reused: true, path: dir };
    }
    await writeJson(join(dir, 'model.json'), artifact);
    await writeJson(join(dir, 'metrics.json'), metrics);
    await writeJson(join(dir, 'training.json'), {
      command: `npm run lab -- train --task ${task} --dataset ${datasetVersion} --arch ${best.architecture} --grid ${grid.join(',')} --epochs ${epochs} --lr ${learningRate} --min-df ${minDf} --class-weight ${best.classWeight} --numeric-weight ${numericWeight}`,
      at: now(), codeCommit: codeCommit(), node: process.version, platform: `${process.platform}-${process.arch}`,
    });
    const { recordHistory } = await import('./registry');
    await recordHistory(task, { action: 'trained', version: artifact.modelVersion, detail: `dataset ${datasetVersion}, ${best.architecture}/${best.classWeight}/C=${best.C}, T=${temperature}, val macro-F1 ${metrics.validation?.model.macroF1 ?? 'n/a'}` });
    progress({ stage: 'done', detail: artifact.modelVersion, percent: 100 });
    return { artifact, metrics, reused: false, path: dir };
  });
}

export async function loadModel(task: TaskName, version: string): Promise<ModelArtifact> {
  const path = join(modelDir(task, version), 'model.json');
  if (!await exists(path)) throw new LabError('NOT_FOUND', `No ${task} model ${version}.`);
  return readJson<ModelArtifact>(path);
}
