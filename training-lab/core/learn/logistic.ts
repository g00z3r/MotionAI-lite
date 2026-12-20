// L2-regularized multinomial logistic regression trained with full-batch Adam.
// No randomness: weights start at zero and examples are visited in a fixed order,
// so the same data and hyperparameters reproduce identical weights.
import type { SparseVector } from './tfidf';

export interface LinearModel { classes: string[]; weights: number[][]; bias: number[] }
export interface TrainOptions { C: number; epochs: number; learningRate: number; classWeight: 'balanced' | 'none'; onEpoch?: (epoch: number, loss: number) => void }

export function softmaxScores(model: LinearModel, x: SparseVector): number[] {
  const scores = model.classes.map((_, k) => {
    let s = model.bias[k];
    const w = model.weights[k];
    for (let j = 0; j < x.indices.length; j++) s += w[x.indices[j]] * x.values[j];
    return s;
  });
  const max = Math.max(...scores);
  const exps = scores.map(s => Math.exp(s - max));
  const total = exps.reduce((a, b) => a + b, 0);
  return exps.map(e => e / total);
}

export function trainLogistic(xs: SparseVector[], ys: number[], classes: string[], dim: number, options: TrainOptions): LinearModel {
  const K = classes.length, n = xs.length;
  const counts = new Array(K).fill(0);
  ys.forEach(y => counts[y]++);
  const sampleWeight = ys.map(y => options.classWeight === 'balanced' ? n / (K * Math.max(1, counts[y])) : 1);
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
  // Round to 1e-9 so serialized artifacts and their hashes are stable.
  model.weights = model.weights.map(row => row.map(x => Math.round(x * 1e9) / 1e9));
  model.bias = model.bias.map(x => Math.round(x * 1e9) / 1e9);
  return model;
}
