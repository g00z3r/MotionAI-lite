import type { SparseVector } from './tfidf';

/** A shallow decision-tree reference. One feature separates two weighted majority votes. */
export function trainStump(xs: SparseVector[], ys: number[], classes: string[]) {
  const parent = classes.map(() => 0);
  const active = new Map<number, number[]>();
  xs.forEach((vector, i) => {
    const label = ys[i];
    parent[label]++;
    for (const index of vector.indices) {
      let counts = active.get(index);
      if (!counts) { counts = classes.map(() => 0); active.set(index,counts); }
      counts[label]++;
    }
  });
  const classWeight = parent.map(n => xs.length / (classes.length * n));
  const votes = (counts: number[]) => counts.map((n,i) => n * classWeight[i]);
  function majority(counts: number[]) {
    return counts.reduce((winner, count, index) => count > counts[winner] ? index : winner, 0);
  }
  const rootVotes = votes(parent);
  const rootLabel = majority(rootVotes);
  let best = { feature: -1, yes: rootLabel, no: rootLabel, count: rootVotes[rootLabel] };
  for (const [feature, counts] of [...active].sort((a,b) => a[0]-b[0])) {
    const yesVotes = votes(counts);
    const noVotes = votes(parent.map((n,i) => n - counts[i]));
    const yes = majority(yesVotes), no = majority(noVotes);
    const count = yesVotes[yes] + noVotes[no];
    if (count > best.count + 1e-9) best = { feature, yes, no, count };
  }
  return (vector: SparseVector) => classes[vector.indices.includes(best.feature) ? best.yes : best.no];
}
