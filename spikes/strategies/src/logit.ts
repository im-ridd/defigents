import { mean, std } from './stats.ts';

/** Logistic regression with a ridge penalty, on standardized columns, solved by Newton steps; `c` as in scikit-learn. */
export function fitLogit(rows: readonly { x: readonly number[]; y: number }[], c: number): (x: readonly number[]) => number {
  const width = rows[0]!.x.length;
  const centre = Array.from({ length: width }, (_, j) => mean(rows.map((r) => r.x[j]!)));
  const scale = Array.from({ length: width }, (_, j) => std(rows.map((r) => r.x[j]!)) || 1);
  const full = (x: readonly number[]) => [1, ...x.map((v, j) => (v - centre[j]!) / scale[j]!)];
  const table = rows.map((r) => full(r.x));
  let w = new Array<number>(width + 1).fill(0);
  const guess = (z: readonly number[]) => 1 / (1 + Math.exp(-z.reduce((s, v, j) => s + v * w[j]!, 0)));
  for (let step = 0; step < 12; step++) {
    const slope = w.map((v, j) => (j === 0 ? 0 : v / c));
    const bend = w.map((_, i) => w.map((_, j) => (i === j && i > 0 ? 1 / c : 0)));
    table.forEach((z, r) => {
      const p = guess(z);
      z.forEach((v, i) => {
        slope[i]! += (p - rows[r]!.y) * v;
        z.forEach((u, j) => (bend[i]![j]! += p * (1 - p) * v * u));
      });
    });
    const move = solve(bend, slope);
    w = w.map((v, j) => v - move[j]!);
    if (Math.max(...move.map(Math.abs)) < 1e-9) break;
  }
  return (x) => guess(full(x));
}

/** Gaussian elimination with pivots. */
export function solve(a: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let k = 0; k < n; k++) {
    const pivot = m.slice(k).reduce((best, row, i) => (Math.abs(row[k]!) > Math.abs(m[best]![k]!) ? i + k : best), k);
    [m[k], m[pivot]] = [m[pivot]!, m[k]!];
    for (let i = k + 1; i < n; i++) {
      const f = m[i]![k]! / m[k]![k]!;
      for (let j = k; j <= n; j++) m[i]![j]! -= f * m[k]![j]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (m[i]![n]! - m[i]!.slice(i + 1, n).reduce((s, v, j) => s + v * x[i + 1 + j]!, 0)) / m[i]![i]!;
  return x;
}
