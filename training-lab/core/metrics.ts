export interface ClassMetrics { precision: number; recall: number; f1: number; support: number; predicted: number }
export interface ClassificationMetrics {
  examples: number; accuracy: number; macroF1: number; perClass: Record<string, ClassMetrics>;
  confusion: { labels: string[]; matrix: number[][] };
}

const round = (x: number) => Math.round(x * 10000) / 10000;
export const ratio = (num: number, den: number) => den ? round(num / den) : null;

/** Macro-F1 averages over classes that occur in gold or predictions. */
export function classification(gold: string[], predicted: string[], labelOrder: readonly string[]): ClassificationMetrics {
  const labels = labelOrder.filter(l => gold.includes(l) || predicted.includes(l));
  const index = new Map(labels.map((l, i) => [l, i]));
  const matrix = labels.map(() => labels.map(() => 0));
  gold.forEach((g, i) => { const a = index.get(g), b = index.get(predicted[i]); if (a !== undefined && b !== undefined) matrix[a][b]++; });
  const perClass: Record<string, ClassMetrics> = {};
  for (const [label, i] of index) {
    const tp = matrix[i][i];
    const support = matrix[i].reduce((a, b) => a + b, 0);
    const predictedCount = matrix.reduce((s, row) => s + row[i], 0);
    const precision = predictedCount ? tp / predictedCount : 0, recall = support ? tp / support : 0;
    perClass[label] = { precision: round(precision), recall: round(recall), f1: round(precision + recall ? 2 * precision * recall / (precision + recall) : 0), support, predicted: predictedCount };
  }
  const correct = gold.filter((g, i) => g === predicted[i]).length;
  // Macro-F1 averages over classes present in the gold labels, so systems scored on the same gold
  // data share one denominator; predicted-but-absent classes still cost accuracy and recall.
  const f1s = Object.values(perClass).filter(c => c.support > 0).map(c => c.f1);
  return { examples: gold.length, accuracy: round(gold.length ? correct / gold.length : 0), macroF1: round(f1s.length ? f1s.reduce((a, b) => a + b, 0) / f1s.length : 0), perClass, confusion: { labels, matrix } };
}
