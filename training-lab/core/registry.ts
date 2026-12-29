// Model registry: champions per task, retained history, gated promotion,
// rollback, export and exact reproduction. Promotion never touches the
// production importer; it only marks the Lab's validated champion.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { latestDataset, readManifest } from './dataset';
import { evaluateModel } from './evaluate';
import { countCriticalErrors } from './diagnostics';
import { migrate } from './migrations';
import { FEATURE_SPEC, type ModelArtifact } from './learn/predict';
import { classification } from './metrics';
import { taskDefinitions } from './learn/predict';
import { LAB_SCHEMA_VERSION, tasks, type Actor, type TaskName } from './schemas';
import { LabError, exists, labPath, listDirs, now, readJson, withLock, writeJson } from './storage';
import { loadModel, modelDir, train, type ModelMetrics } from './train';
import { readExamples } from './dataset';

const require = createRequire(import.meta.url);
const Zip = require('adm-zip') as new () => { addLocalFolder(path: string, zipPath?: string): void; addFile(name: string, data: Buffer): void; writeZip(path: string): void };

interface HistoryEntry { at: string; action: string; version: string | null; actor?: string; detail?: string; gate?: unknown }
interface Registry { schemaVersion: number; tasks: Record<string, { champion: string | null; previous: string[]; history: HistoryEntry[] }> }

const registryPath = () => labPath('models', 'registry.json');
async function readRegistry(): Promise<Registry> {
  return migrate<Registry>('registry', await readJson(registryPath(), { schemaVersion: LAB_SCHEMA_VERSION, tasks: {} }));
}
const entry = (registry: Registry, task: TaskName) => registry.tasks[task] ??= { champion: null, previous: [], history: [] };

export async function recordHistory(task: TaskName, item: Omit<HistoryEntry, 'at'>) {
  await withLock(async () => {
    const registry = await readRegistry();
    const e = entry(registry, task);
    e.history.push({ at: now(), ...item });
    e.history = e.history.slice(-500);
    await writeJson(registryPath(), registry);
  });
}

export async function listModels(task?: TaskName) {
  const registry = await readRegistry();
  const out = [];
  for (const t of task ? [task] : tasks) {
    for (const version of await listDirs(labPath('models', t))) {
      if (!await exists(join(modelDir(t, version), 'model.json'))) continue;
      const artifact = await readJson<ModelArtifact>(join(modelDir(t, version), 'model.json'));
      const metrics = await readJson<ModelMetrics>(join(modelDir(t, version), 'metrics.json'));
      out.push({
        task: t, version, champion: registry.tasks[t]?.champion === version, previous: registry.tasks[t]?.previous.includes(version) ?? false,
        trainedAt: artifact.trainedAt, datasetVersion: artifact.datasetVersion, C: artifact.hyperparameters.C, features: artifact.vectorizer.vocab.length,
        validationMacroF1: metrics.validation?.model.macroF1 ?? null, baselineMacroF1: metrics.validation?.baseline.macroF1 ?? null,
        validationAccuracy: metrics.validation?.model.accuracy ?? null, stale: artifact.featureSpec !== FEATURE_SPEC[t],
      });
    }
  }
  return { models: out.sort((a, b) => b.trainedAt.localeCompare(a.trainedAt)), champions: Object.fromEntries(tasks.map(t => [t, registry.tasks[t]?.champion ?? null])), history: registry.tasks };
}

export async function showModel(task: TaskName, version: string) {
  const artifact = await loadModel(task, version);
  const metrics = await readJson<ModelMetrics>(join(modelDir(task, version), 'metrics.json'));
  const training = await readJson<Record<string, unknown>>(join(modelDir(task, version), 'training.json'), {});
  // Strongest features per class: what the model actually relies on.
  const topFeatures = Object.fromEntries(artifact.model.classes.map((c, k) => {
    const w = artifact.model.weights[k];
    const ranked = w.map((x, j) => [j, x] as const).filter(([j]) => j < artifact.vectorizer.vocab.length).sort((a, b) => b[1] - a[1]).slice(0, 12);
    return [c, ranked.map(([j, x]) => `${artifact.vectorizer.vocab[j]} (${x.toFixed(2)})`)];
  }));
  const { model: _m, vectorizer, ...summary } = artifact;
  return { ...summary, features: vectorizer.vocab.length, metrics, training, topFeatures };
}

/** Side-by-side validation metrics on one dataset (the latest by default). */
export async function compareModels(task: TaskName, a: string, b: string, datasetVersion?: string) {
  const version = datasetVersion ?? (await latestDataset()).version;
  const [x, y] = await Promise.all([evaluateModel({ task, version: a, datasetVersion: version, save: false }), evaluateModel({ task, version: b, datasetVersion: version, save: false })]);
  const classes = [...new Set([...Object.keys(x.modelMetrics.perClass), ...Object.keys(y.modelMetrics.perClass)])];
  return {
    task, datasetVersion: version, split: 'validation',
    summary: { [a]: { macroF1: x.modelMetrics.macroF1, accuracy: x.modelMetrics.accuracy }, [b]: { macroF1: y.modelMetrics.macroF1, accuracy: y.modelMetrics.accuracy }, baseline: { macroF1: x.baselineMetrics.macroF1, accuracy: x.baselineMetrics.accuracy } },
    perClass: classes.map(c => ({ label: c, [a]: x.modelMetrics.perClass[c] ?? null, [b]: y.modelMetrics.perClass[c] ?? null, baseline: x.baselineMetrics.perClass[c] ?? null })),
  };
}

export const MIN_VALIDATION_EXAMPLES = 20;
export const MAX_RECALL_DROP = 0.05;
/** A deterministic baseline class with precision below this threshold is an overpredicting catch-all, not a high-precision guard. */
export const CATCH_ALL_PRECISION_CEILING = 0.65;
export const CATCH_ALL_MIN_F1_GAIN = 0.05;
export const CATCH_ALL_MIN_RECALL = 0.70;

/**
 * Promotion gate:
 * 1. Feature spec current
 * 2. >= 20 validation examples
 * 3. Strictly beats interpreter baseline macro-F1 (and current champion if present)
 * 4. Does not increase critical errors relative to reference (and never worse than baseline)
 * 5. No class recall drop > 5 points vs reference — except when comparing against an overpredicting
 *    catch-all baseline (ref precision < 0.65) where the candidate improves that class's F1 by >= 5 points
 *    while preserving >= 0.70 recall on it.
 */
export async function promotionGate(task: TaskName, version: string, datasetVersion?: string) {
  const dataset = datasetVersion ?? (await latestDataset()).version;
  const artifact = await loadModel(task, version);
  const checks: { check: string; passed: boolean; detail: string }[] = [];
  checks.push({ check: 'feature spec current', passed: artifact.featureSpec === FEATURE_SPEC[task], detail: artifact.featureSpec });
  if (!checks[0].passed) return { task, version, datasetVersion:dataset, passed:false, checks, candidate:null };
  const validation = (await readExamples(dataset,task)).filter(example=>example.split === 'validation');
  if (!validation.length) {
    checks.push({ check:'enough validation evidence',passed:false,detail:'No verified validation examples.' });
    return { task, version, datasetVersion:dataset, passed:false, checks, candidate:null };
  }
  const candidate = await evaluateModel({ task, version, datasetVersion: dataset, save: false });
  const { predictLabels, restrictedFitSources } = await import('./train');
  const restricted = await restrictedFitSources(artifact.datasetVersion, task);
  checks.push({check:'fitting source permission', passed:restricted === 0,
    detail:restricted ? `${restricted} fitting outlines permit evaluation only` : 'No evaluation-only outlines in available fitting inputs'});
  const goldLabels = validation.map(e => e.label);
  const baseLabels = validation.map(e => e.baseline);
  const candLabels = predictLabels(artifact, validation);
  const candCrit = countCriticalErrors(task, goldLabels, candLabels);
  const baseCrit = countCriticalErrors(task, goldLabels, baseLabels);

  checks.push({ check: 'enough validation evidence', passed: candidate.modelMetrics.examples >= MIN_VALIDATION_EXAMPLES, detail: `${candidate.modelMetrics.examples} examples from ${candidate.documents} documents (minimum ${MIN_VALIDATION_EXAMPLES})` });
  checks.push({ check: 'beats interpreter baseline', passed: candidate.modelMetrics.macroF1 > candidate.baselineMetrics.macroF1, detail: `macro-F1 ${candidate.modelMetrics.macroF1} vs baseline ${candidate.baselineMetrics.macroF1}` });
  const registry = await readRegistry();
  const champion = registry.tasks[task]?.champion;
  let reference = candidate.baselineMetrics, referenceName = 'baseline', refCrit = baseCrit;
  let comparingToBaseline = true;
  if (champion && champion !== version) {
    const champArtifact = await loadModel(task, champion);
    if (champArtifact.featureSpec === FEATURE_SPEC[task]) {
      const current = await evaluateModel({ task, version: champion, datasetVersion: dataset, save: false });
      refCrit = countCriticalErrors(task, goldLabels, predictLabels(champArtifact, validation));
      checks.push({ check: 'beats current champion', passed: candidate.modelMetrics.macroF1 > current.modelMetrics.macroF1, detail: `macro-F1 ${candidate.modelMetrics.macroF1} vs ${champion} ${current.modelMetrics.macroF1}` });
      reference = current.modelMetrics; referenceName = champion; comparingToBaseline = false;
    } else {
      checks.push({ check: 'replaces stale champion', passed: true, detail: `${champion} uses outdated ${champArtifact.featureSpec} (current ${FEATURE_SPEC[task]})` });
    }
  }
  checks.push({
    check: `critical errors <= ${referenceName}`,
    passed: candCrit.total <= refCrit.total && candCrit.total <= baseCrit.total,
    detail: `${candCrit.total} vs ${referenceName} ${refCrit.total}${comparingToBaseline ? '' : ` (baseline ${baseCrit.total})`}`,
  });
  const catchAllNotes: string[] = [];
  const drops = Object.entries(reference.perClass).filter(([c, m]) => {
    if (m.support <= 0) return false;
    const cm = candidate.modelMetrics.perClass[c];
    const candRecall = cm?.recall ?? 0;
    if (candRecall >= m.recall - MAX_RECALL_DROP) return false;
    if (comparingToBaseline && m.precision < CATCH_ALL_PRECISION_CEILING && (cm?.f1 ?? 0) >= m.f1 + CATCH_ALL_MIN_F1_GAIN && candRecall >= CATCH_ALL_MIN_RECALL) {
      catchAllNotes.push(`${c}: R ${candRecall} vs catch-all base R ${m.recall}/P ${m.precision} (F1 ${cm?.f1 ?? 0} vs ${m.f1})`);
      return false;
    }
    return true;
  }).map(([c, m]) => `${c}: ${candidate.modelMetrics.perClass[c]?.recall ?? 0} vs ${m.recall}`);
  checks.push({
    check: `no class recall drop > ${MAX_RECALL_DROP * 100} points vs ${referenceName}`,
    passed: drops.length === 0,
    detail: drops.join('; ') || (catchAllNotes.length ? `none (catch-all F1-improved: ${catchAllNotes.join('; ')})` : 'none'),
  });
  return { task, version, datasetVersion: dataset, passed: checks.every(c => c.passed), checks, candidate: { macroF1: candidate.modelMetrics.macroF1, baselineMacroF1: candidate.baselineMetrics.macroF1 } };
}

export async function promote(task: TaskName, version: string, actor: Actor, options: { force?: boolean; reason?: string } = {}) {
  const gate = await promotionGate(task, version);
  if (!gate.candidate) return { promoted:false, gate };
  if (!gate.passed && !options.force) return { promoted: false, gate };
  if (!gate.passed && !options.reason) throw new LabError('INVALID_INPUT', 'Forcing a promotion that failed its gate requires --reason.');
  await withLock(async () => {
    const registry = await readRegistry();
    const e = entry(registry, task);
    if (e.champion && e.champion !== version) e.previous.push(e.champion);
    e.champion = version;
    e.history.push({ at: now(), action: gate.passed ? 'promoted' : 'force-promoted', version, actor: `${actor.type}:${actor.id}`, detail: options.reason, gate: gate.checks });
    await writeJson(registryPath(), registry);
  });
  return { promoted: true, gate };
}

export async function rollback(task: TaskName, actor: Actor, reason?: string) {
  return withLock(async () => {
    const registry = await readRegistry();
    const e = entry(registry, task);
    if (!e.champion) throw new LabError('NOTHING_TO_ROLL_BACK', `No champion for ${task}.`);
    const replaced = e.champion;
    e.champion = e.previous.pop() ?? null;
    e.history.push({ at: now(), action: 'rolled-back', version: e.champion, actor: `${actor.type}:${actor.id}`, detail: `replaced ${replaced}${reason ? `: ${reason}` : ''}` });
    await writeJson(registryPath(), registry);
    return { task, champion: e.champion, replaced };
  });
}

export async function championOf(task: TaskName) { return (await readRegistry()).tasks[task]?.champion ?? null; }

export async function exportModel(task: TaskName, version: string, out: string) {
  const artifact = await loadModel(task, version);
  const manifest = await readManifest(artifact.datasetVersion).catch(() => undefined);
  const zip = new Zip();
  zip.addLocalFolder(modelDir(task, version), version);
  if (manifest) zip.addFile(`${version}/dataset-manifest.json`, Buffer.from(JSON.stringify(manifest, null, 2)));
  zip.addFile(`${version}/REPRODUCE.txt`, Buffer.from([
    `Model ${version} (${task}), feature spec ${artifact.featureSpec}, weights hash ${artifact.weightsHash}.`,
    `Trained on dataset ${artifact.datasetVersion} at ${artifact.trainedAt} from code ${artifact.codeCommit}.`,
    `Reproduce: npm run lab -- reproduce ${task} ${version}`,
    'Inference: training-lab/core/learn/predict.ts predict(artifact, input). No network, GPU or generative model is required.',
  ].join('\n')));
  zip.writeZip(out);
  return { version, path: out };
}

/** Retrain from the recorded dataset and hyperparameters; require identical weights and metrics. */
export async function reproduce(task: TaskName, version: string) {
  const artifact = await loadModel(task, version);
  const h = artifact.hyperparameters;
  const again = await train({
    task,
    datasetVersion: artifact.datasetVersion,
    grid: [h.C],
    epochs: h.epochs,
    learningRate: h.learningRate,
    minDf: h.minDf,
    classWeight: h.classWeight,
    architecture: h.architecture ?? artifact.architecture ?? 'logistic',
    selection: artifact.selection.method ?? 'validation',
    calibrate: artifact.calibration ? artifact.calibration.method !== 'none' : false,
    fieldWeighted: !!artifact.vectorizer.fieldWeights,
    numericWeight: h.numericWeight,
    seed: artifact.seed,
    dryRun: true,
  });
  const stored = await readJson<ModelMetrics>(join(modelDir(task, version), 'metrics.json'));
  const validation = (await readExamples(artifact.datasetVersion, task)).filter(e => e.split === 'validation');
  const sameWeights = again.artifact.weightsHash === artifact.weightsHash;
  const sameMetrics = JSON.stringify(again.metrics.validation?.model ?? null) === JSON.stringify(stored.validation?.model ?? null);
  const reloaded = validation.length ? classification(validation.map(e => e.label), (await import('./train')).predictLabels(artifact, validation), taskDefinitions[task].classes).macroF1 : null;
  return { task, version, reproduced: sameWeights && sameMetrics, sameWeights, sameMetrics, weightsHash: { stored: artifact.weightsHash, retrained: again.artifact.weightsHash },
    validationMacroF1: { stored: stored.validation?.model.macroF1 ?? null, retrained: again.metrics.validation?.model.macroF1 ?? null, reloadedArtifact: reloaded } };
}
