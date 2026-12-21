// Deterministic lightweight linear learners:
// 1. L2-regularized multinomial logistic regression (full-batch Adam)
// 2. L2-regularized One-vs-Rest squared-hinge linear SVM (full-batch Adam)
// Plus deterministic post-hoc temperature scaling for probability calibration.
// Zero randomness: weights start at zero and examples are visited in fixed order.
import type { SparseVector } from './tfidf';

export type ModelArchitecture = 'logistic' | 'linear-svm';
export type ClassWeightMode = 'balanced' | 'sqrt-balanced' | 'none';

export interface LinearModel { classes: string[]; weights: number[][]; bias: number[] }
export interface TrainOptions {
  C: number;
  epochs: number;
  learningRate: number;
  classWeight: ClassWeightMode;
  architecture?: ModelArchitecture;
  onEpoch?: (epoch: number, loss: number) => void;
}

export function rawScores(model: LinearModel, x: SparseVector): number[] {
  return model.classes.map((_, k) => {
    let s = model.bias[k];
    const w = model.weights[k];
    for (let j = 0; j < x.indices.length; j++) s += w[x.indices[j]] * x.values[j];
    return s;
  });
}

export function softmaxFromLogits(logits: number[], temperature = 1): number[] {
  const t = Math.max(0.05, temperature);
  const scaled = logits.map(s => s / t);
  const max = Math.max(...scaled);
  const exps = scaled.map(s => Math.exp(s - max));
  const total = exps.reduce((a, b) => a + b, 0);
  return exps.map(e => e / total);
}

export function softmaxScores(model: LinearModel, x: SparseVector, temperature = 1): number[] {
  return softmaxFromLogits(rawScores(model, x), temperature);
}

function computeSampleWeights(ys: number[], K: number, mode: ClassWeightMode): number[] {
  const n = ys.length;
  if (mode === 'none') return ys.map(() => 1);
  const counts = new Array(K).fill(0);
  ys.forEach(y => counts[y]++);
  return ys.map(y => {
    const bal = n / (K * Math.max(1, counts[y]));
    return mode === 'sqrt-balanced' ? Math.sqrt(bal) : bal;
  });
}

export function trainLogistic(xs: SparseVector[], ys: number[], classes: string[], dim: number, options: TrainOptions): LinearModel {
  if (options.architecture === 'linear-svm') return trainSquaredHingeSVM(xs, ys, classes, dim, options);
  const K = classes.length, n = xs.length;
  const sampleWeight = computeSampleWeights(ys, K, options.classWeight);
  const weightTotal = sampleWeight.reduce((a, b) => a + b, 0) || 1;
  const lambda = 1 / (options.C * Math.max(1, n));
  const model: LinearModel = { classes, weights: classes.map(() => new Array(dim).fill(0)), bias: new Array(K).fill(0) };
  const m = classes.map(() => new Float64Array(dim + 1)), v = classes.map(() => new Float64Array(dim + 1));
  const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;
  for (let epoch = 1; epoch <= options.epochs; epoch++) {
    const grad = classes.map(() => new Float64Array(dim + 1));
    let loss = 0;
    for (let i = 0; i < n; i++) {
      const p = softmaxScores(model, xs[i]);
      const sw = sampleWeight[i] / weightTotal;
      loss -= sw * Math.log(Math.max(1e-12, p[ys[i]]));
      for (let k = 0; k < K; k++) {
        const g = (p[k] - (k === ys[i] ? 1 : 0)) * sw;
        if (g === 0) continue;
        const gk = grad[k];
        for (let j = 0; j < xs[i].indices.length; j++) gk[xs[i].indices[j]] += g * xs[i].values[j];
        gk[dim] += g;
      }
    }
    for (let k = 0; k < K; k++) {
      const w = model.weights[k];
      for (let j = 0; j < dim; j++) { grad[k][j] += lambda * w[j]; loss += 0.5 * lambda * w[j] * w[j]; }
      for (let j = 0; j <= dim; j++) {
        const g = grad[k][j];
        m[k][j] = beta1 * m[k][j] + (1 - beta1) * g;
        v[k][j] = beta2 * v[k][j] + (1 - beta2) * g * g;
        const step = options.learningRate * (m[k][j] / (1 - beta1 ** epoch)) / (Math.sqrt(v[k][j] / (1 - beta2 ** epoch)) + eps);
        if (j === dim) model.bias[k] -= step; else w[j] -= step;
      }
    }
    options.onEpoch?.(epoch, loss);
  }
  model.weights = model.weights.map(row => row.map(x => Math.round(x * 1e9) / 1e9));
  model.bias = model.bias.map(x => Math.round(x * 1e9) / 1e9);
  return model;
}

/** One-vs-Rest L2-regularized squared-hinge linear SVM, deterministic full-batch Adam. */
export function trainSquaredHingeSVM(xs: SparseVector[], ys: number[], classes: string[], dim: number, options: TrainOptions): LinearModel {
  const K = classes.length, n = xs.length;
  const sampleWeight = computeSampleWeights(ys, K, options.classWeight);
  const weightTotal = sampleWeight.reduce((a, b) => a + b, 0) || 1;
  const lambda = 1 / (options.C * Math.max(1, n));
  const model: LinearModel = { classes, weights: classes.map(() => new Array(dim).fill(0)), bias: new Array(K).fill(0) };
  const m = classes.map(() => new Float64Array(dim + 1)), v = classes.map(() => new Float64Array(dim + 1));
  const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;
  for (let epoch = 1; epoch <= options.epochs; epoch++) {
    const grad = classes.map(() => new Float64Array(dim + 1));
    let loss = 0;
    for (let i = 0; i < n; i++) {
      const scores = rawScores(model, xs[i]);
      const sw = sampleWeight[i] / weightTotal;
      for (let k = 0; k < K; k++) {
        const target = k === ys[i] ? 1 : -1;
        const margin = 1 - target * scores[k];
        if (margin <= 0) continue;
        loss += sw * margin * margin;
        const g = -2 * target * margin * sw;
        const gk = grad[k];
        for (let j = 0; j < xs[i].indices.length; j++) gk[xs[i].indices[j]] += g * xs[i].values[j];
        gk[dim] += g;
      }
    }
    for (let k = 0; k < K; k++) {
      const w = model.weights[k];
      for (let j = 0; j < dim; j++) { grad[k][j] += lambda * w[j]; loss += 0.5 * lambda * w[j] * w[j]; }
      for (let j = 0; j <= dim; j++) {
        const g = grad[k][j];
        m[k][j] = beta1 * m[k][j] + (1 - beta1) * g;
        v[k][j] = beta2 * v[k][j] + (1 - beta2) * g * g;
        const step = options.learningRate * (m[k][j] / (1 - beta1 ** epoch)) / (Math.sqrt(v[k][j] / (1 - beta2 ** epoch)) + eps);
        if (j === dim) model.bias[k] -= step; else w[j] -= step;
      }
    }
    options.onEpoch?.(epoch, loss);
  }
  model.weights = model.weights.map(row => row.map(x => Math.round(x * 1e9) / 1e9));
  model.bias = model.bias.map(x => Math.round(x * 1e9) / 1e9);
  return model;
}

/** Deterministic 1D search for softmax temperature minimizing NLL on held-out logits. */
export function calibrateTemperature(logitsList: number[][], goldIndices: number[]): number {
  if (logitsList.length < 10) return 1;
  const nll = (T: number) => {
    let sum = 0;
    for (let i = 0; i < logitsList.length; i++) {
      const probs = softmaxFromLogits(logitsList[i], T);
      sum -= Math.log(Math.max(1e-12, probs[goldIndices[i]] ?? 1e-12));
    }
    return sum / logitsList.length;
  };
  let bestT = 1, bestLoss = nll(1);
  // Coarse log-spaced grid from 0.1 to 4.0
  for (let i = 0; i <= 40; i++) {
    const T = 0.1 * Math.pow(40, i / 40);
    const l = nll(T);
    if (l < bestLoss) { bestLoss = l; bestT = T; }
  }
  // Golden-section refinement around bestT
  let lo = Math.max(0.08, bestT * 0.7), hi = Math.min(5.0, bestT * 1.4);
  const phi = (Math.sqrt(5) - 1) / 2;
  for (let iter = 0; iter < 25; iter++) {
    const c = hi - phi * (hi - lo);
    const d = lo + phi * (hi - lo);
    if (nll(c) < nll(d)) hi = d; else lo = c;
  }
  const refined = (lo + hi) / 2;
  const finalT = nll(refined) < bestLoss ? refined : bestT;
  return Math.round(finalT * 10000) / 10000;
}
