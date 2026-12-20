// Reproducible training: fit on the train split, choose C on validation,
// save a JSON artifact named by its own content hash.
import { join } from 'node:path';
import { latestDataset, readExamples, type DatasetExample } from './dataset';
import { classification, type ClassificationMetrics } from './metrics';
import { featurize, FEATURE_SPEC, taskDefinitions, type ModelArtifact } from './learn/predict';
import { fitVectorizer, transform, vectorDimension } from './learn/tfidf';
import { softmaxScores, trainLogistic } from './learn/logistic';
import { LAB_SCHEMA_VERSION, type TaskName } from './schemas';
import { LabError, codeCommit, exists, labPath, now, readJson, safeId, stableHash, withLock, writeJson } from './storage';

export interface TrainOptions {
  task: TaskName; datasetVersion?: string; grid?: number[]; epochs?: number; learningRate?: number; minDf?: number;
  classWeight?: 'balanced' | 'none'; numericWeight?: number; seed?: number;
  onProgress?: (event: { stage: string; detail?: string; percent: number }) => void;
  /** Reproduction runs train without saving or registering. */
  dryRun?: boolean;
}
export interface TrainResult { artifact: ModelArtifact; metrics: ModelMetrics; reused: boolean; path?: string }
export interface ModelMetrics { validation: { model: ClassificationMetrics; baseline: ClassificationMetrics } | null; train: ClassificationMetrics; datasetVersion: string; seconds: number }

export const modelDir = (task: TaskName, version: string) => labPath('models', task, safeId(version));

export function predictLabels(artifact: ModelArtifact, examples: DatasetExample[]) {
  return examples.map(e => {
    const probs = softmaxScores(artifact.model, transform(artifact.vectorizer, featurize(artifact.task, e.input)));
    let best = 0;
    probs.forEach((p, k) => { if (p > probs[best]) best = k; });
    return artifact.model.classes[best];
  });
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
  const trainSet = all.filter(e => e.split === 'train'), validation = all.filter(e => e.split === 'validation');
  const classes = definition.classes.filter(c => trainSet.some(e => e.label === c));
  if (trainSet.length < 10 || classes.length < 2) {
    throw new LabError('INSUFFICIENT_DATA', `Task ${task} has ${trainSet.length} training examples across ${classes.length} label(s) in ${datasetVersion}. Review more documents (need at least 10 examples and 2 labels).`);
  }
  const hyper = { epochs: options.epochs ?? 300, learningRate: options.learningRate ?? 0.05, minDf: options.minDf ?? 2, classWeight: options.classWeight ?? 'balanced' as const, numericWeight: options.numericWeight ?? 0.5 };
  const grid = options.grid ?? [0.3, 1, 3, 10];
  const seed = options.seed ?? 1507;
  const trainFeatures = trainSet.map(e => featurize(task, e.input));
  const vectorizer = fitVectorizer(trainFeatures, definition.numeric, hyper.minDf, hyper.numericWeight);
  const xs = trainFeatures.map(f => transform(vectorizer, f));
  const ys = trainSet.map(e => classes.indexOf(e.label));
  const dim = vectorDimension(vectorizer);
  progress({ stage: 'features', detail: `${trainSet.length} train / ${validation.length} validation examples, ${dim} features`, percent: 8 });
  const candidates: { C: number; artifact: ModelArtifact; macroF1: number }[] = [];
  for (const [i, C] of grid.entries()) {
    const model = trainLogistic(xs, ys, classes, dim, {
      C, ...hyper, onEpoch: (epoch, loss) => {
        if (epoch % 50 === 0 || epoch === hyper.epochs) progress({ stage: 'train', detail: `C=${C} epoch ${epoch}/${hyper.epochs} loss ${loss.toFixed(4)}`, percent: Math.round(10 + 80 * (i + epoch / hyper.epochs) / grid.length) });
      },
    });
    const weightsHash = stableHash({ vectorizer, model, featureSpec: FEATURE_SPEC[task] });
    const artifact: ModelArtifact = {
      schemaVersion: LAB_SCHEMA_VERSION, kind: 'motion-training-lab-model', task, modelVersion: `${task}-${weightsHash.slice(0, 10)}`,
      featureSpec: FEATURE_SPEC[task], vectorizer, model, hyperparameters: { C, ...hyper }, selection: { grid, validationMacroF1: {} },
      seed, datasetVersion, trainedAt: now(), codeCommit: codeCommit(),
      trainCounts: Object.fromEntries(classes.map(c => [c, trainSet.filter(e => e.label === c).length])), weightsHash,
    };
    const macroF1 = validation.length ? classification(validation.map(e => e.label), predictLabels(artifact, validation), definition.classes).macroF1 : (C === 1 ? 1 : 0);
    candidates.push({ C, artifact, macroF1 });
  }
  // Highest validation macro-F1; ties go to the stronger regularization (smaller C).
  const best = [...candidates].sort((a, b) => b.macroF1 - a.macroF1 || a.C - b.C)[0];
  const artifact = best.artifact;
  artifact.selection.validationMacroF1 = Object.fromEntries(candidates.map(c => [String(c.C), c.macroF1]));
  const metrics: ModelMetrics = {
    datasetVersion, seconds: Math.round((Date.now() - started) / 100) / 10,
    train: classification(trainSet.map(e => e.label), predictLabels(artifact, trainSet), definition.classes),
    validation: validation.length ? {
      model: classification(validation.map(e => e.label), predictLabels(artifact, validation), definition.classes),
      baseline: classification(validation.map(e => e.label), validation.map(e => e.baseline), definition.classes),
    } : null,
  };
  progress({ stage: 'save', detail: artifact.modelVersion, percent: 95 });
  if (options.dryRun) return { artifact, metrics, reused: false };
  return withLock(async () => {
    const dir = modelDir(task, artifact.modelVersion);
    if (await exists(join(dir, 'model.json'))) {
      // Identical weights: keep the saved artifact (version, trainedAt) but refresh the derived
      // metrics and selection scores so they always reflect the current evaluation code.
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
      command: `npm run lab -- train --task ${task} --dataset ${datasetVersion} --grid ${grid.join(',')} --epochs ${hyper.epochs} --lr ${hyper.learningRate} --min-df ${hyper.minDf} --class-weight ${hyper.classWeight} --numeric-weight ${hyper.numericWeight}`,
      at: now(), codeCommit: codeCommit(), node: process.version, platform: `${process.platform}-${process.arch}`,
    });
    const { recordHistory } = await import('./registry');
    await recordHistory(task, { action: 'trained', version: artifact.modelVersion, detail: `dataset ${datasetVersion}, validation macro-F1 ${metrics.validation?.model.macroF1 ?? 'n/a'}` });
    progress({ stage: 'done', detail: artifact.modelVersion, percent: 100 });
    return { artifact, metrics, reused: false, path: dir };
  });
}

export async function loadModel(task: TaskName, version: string): Promise<ModelArtifact> {
  const path = join(modelDir(task, version), 'model.json');
  if (!await exists(path)) throw new LabError('NOT_FOUND', `No ${task} model ${version}.`);
  return readJson<ModelArtifact>(path);
}
