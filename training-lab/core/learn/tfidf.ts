// TF-IDF vectorizer with optional field-grouped L2 normalization and appended
// standardized numeric features. Pure and deterministic: vocabulary order is
// lexicographic, so artifacts are byte-reproducible.
import type { Featurized } from '../tasks/common';

export interface Vectorizer {
  vocab: string[];
  idf: number[];
  numericNames: string[];
  numericMean: number[];
  numericStd: number[];
  numericWeight: number;
  /** Optional per-prefix scaling weights; when present, each prefix group is L2-normalized independently so long context blocks never drown target anchors. */
  fieldWeights?: Record<string, number>;
}
export interface SparseVector { indices: number[]; values: number[] }

export function fitVectorizer(
  examples: Featurized[],
  numericNames: string[],
  minDf = 2,
  numericWeight = 0.5,
  fieldWeights?: Record<string, number>,
): Vectorizer {
  const df = new Map<string, number>();
  for (const ex of examples) for (const token of new Set(ex.tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  const vocab = [...df.entries()].filter(([, count]) => count >= minDf).map(([token]) => token).sort();
  const n = examples.length;
  const idf = vocab.map(token => Math.log((1 + n) / (1 + df.get(token)!)) + 1);
  const dims = numericNames.length;
  const numericMean = new Array(dims).fill(0), numericStd = new Array(dims).fill(0);
  for (const ex of examples) ex.numeric.forEach((v, i) => { numericMean[i] += v / Math.max(1, n); });
  for (const ex of examples) ex.numeric.forEach((v, i) => { numericStd[i] += (v - numericMean[i]) ** 2 / Math.max(1, n); });
  return {
    vocab, idf, numericNames, numericMean,
    numericStd: numericStd.map(s => Math.sqrt(s) || 1),
    numericWeight,
    ...(fieldWeights ? { fieldWeights } : {}),
  };
}

export function vectorDimension(v: Vectorizer) { return v.vocab.length + v.numericNames.length; }

/** Binary search over the sorted vocabulary (no Map needed after reload). */
function indexOf(vocab: string[], token: string) {
  let lo = 0, hi = vocab.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = vocab[mid] < token ? -1 : vocab[mid] > token ? 1 : 0;
    if (cmp === 0) return mid;
    if (cmp < 0) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

function tokenPrefix(token: string): string {
  const colon = token.indexOf(':');
  return colon > 0 ? token.slice(0, colon) : '_';
}

export function transform(v: Vectorizer, ex: Featurized): SparseVector {
  const counts = new Map<number, number>();
  for (const token of ex.tokens) {
    const i = indexOf(v.vocab, token);
    if (i >= 0) counts.set(i, (counts.get(i) ?? 0) + 1);
  }
  const raw = [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([i, tf]) => [i, (1 + Math.log(tf)) * v.idf[i]] as [number, number]);
  let indices: number[];
  let values: number[];
  if (v.fieldWeights) {
    // Normalize each prefix group independently, apply field weight, then lightly L2-normalize the combined text vector.
    const groupNormSq = new Map<string, number>();
    for (const [i, val] of raw) {
      const p = tokenPrefix(v.vocab[i]);
      groupNormSq.set(p, (groupNormSq.get(p) ?? 0) + val * val);
    }
    const scaled = raw.map(([i, val]) => {
      const p = tokenPrefix(v.vocab[i]);
      const gNorm = Math.sqrt(groupNormSq.get(p) ?? 1) || 1;
      const w = v.fieldWeights![p] ?? v.fieldWeights!._ ?? 1;
      return [i, (val / gNorm) * w] as [number, number];
    });
    const totalNorm = Math.sqrt(scaled.reduce((s, [, x]) => s + x * x, 0)) || 1;
    indices = scaled.map(([i]) => i);
    values = scaled.map(([, x]) => x / totalNorm);
  } else {
    const norm = Math.sqrt(raw.reduce((s, [, x]) => s + x * x, 0)) || 1;
    indices = raw.map(([i]) => i);
    values = raw.map(([, x]) => x / norm);
  }
  ex.numeric.forEach((x, k) => {
    const scaled = ((x - v.numericMean[k]) / v.numericStd[k]) * v.numericWeight;
    if (scaled !== 0) { indices.push(v.vocab.length + k); values.push(Math.max(-5, Math.min(5, scaled))); }
  });
  return { indices, values };
}
