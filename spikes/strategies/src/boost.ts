/** Gradient boosting of regression trees on squared error, on columns cut into 32 bins; no randomness. */
export interface Forest {
  predict: (row: number) => number;
}

const BINS = 32;
const LEAST = 50;
const RIDGE = 1;

interface Node {
  column: number;
  /** Rows whose bin is up to this one go left. */
  bin: number;
  value: number;
  leaf: boolean;
}

/** Bins of a column for every row, with limits taken from the training rows only. */
function cut(column: Float64Array, from: number, to: number): Uint8Array {
  const sorted = column.slice(from, to).sort();
  const limits = Array.from({ length: BINS - 1 }, (_, k) => sorted[Math.floor(((k + 1) * sorted.length) / BINS)]!);
  return Uint8Array.from(column, (x) => {
    let [low, high] = [0, BINS - 1];
    while (low < high) {
      const half = (low + high) >> 1;
      if (x > limits[half]!) low = half + 1;
      else high = half;
    }
    return low;
  });
}

/** Learns `target` on the rows [from, to) of the columns; the forest answers for any row of the same columns. */
export function boost(columns: readonly Float64Array[], target: Float64Array, from: number, to: number, o: { trees: number; depth: number; rate: number }): Forest {
  const bins = columns.map((c) => cut(c, from, to));
  const n = to - from;
  const base = target.slice(from, to).reduce((s, x) => s + x, 0) / n;
  const error = Float64Array.from({ length: n }, (_, r) => target[from + r]! - base);
  const place = new Uint8Array(n);
  const width = 1 << o.depth;
  const sums = new Float64Array(width * BINS);
  const counts = new Float64Array(width * BINS);
  const forest: Node[][] = [];
  for (let t = 0; t < o.trees; t++) {
    // A full tree kept as a heap: the children of node `k` are 2k+1 and 2k+2.
    const tree: Node[] = Array.from({ length: 2 * width - 1 }, () => ({ column: 0, bin: 0, value: 0, leaf: true }));
    place.fill(0);
    for (let level = 0; level < o.depth; level++) {
      const first = (1 << level) - 1;
      const nodes = 1 << level;
      const best = new Float64Array(nodes).fill(1e-12);
      bins.forEach((bin, column) => {
        sums.fill(0, 0, nodes * BINS);
        counts.fill(0, 0, nodes * BINS);
        for (let r = 0; r < n; r++) {
          const at = (place[r]! - first) * BINS + bin[from + r]!;
          if (at < 0) continue;
          sums[at]! += error[r]!;
          counts[at]! += 1;
        }
        for (let k = 0; k < nodes; k++) {
          if (level > 0 && tree[(first + k - 1) >> 1]!.leaf) continue;
          let [whole, rows] = [0, 0];
          for (let b = 0; b < BINS; b++) [whole, rows] = [whole + sums[k * BINS + b]!, rows + counts[k * BINS + b]!];
          let [left, few] = [0, 0];
          for (let b = 0; b < BINS - 1; b++) {
            left += sums[k * BINS + b]!;
            few += counts[k * BINS + b]!;
            if (few < LEAST || rows - few < LEAST) continue;
            const gain = (left * left) / (few + RIDGE) + (whole - left) ** 2 / (rows - few + RIDGE) - (whole * whole) / (rows + RIDGE);
            if (gain > best[k]!) {
              best[k] = gain;
              Object.assign(tree[first + k]!, { column, bin: b, leaf: false });
            }
          }
        }
      });
      for (let r = 0; r < n; r++) {
        const node = place[r]!;
        if (node < first || tree[node]!.leaf) continue;
        place[r] = 2 * node + (bins[tree[node]!.column]![from + r]! <= tree[node]!.bin ? 1 : 2);
      }
    }
    const total = new Float64Array(tree.length);
    const rows = new Float64Array(tree.length);
    for (let r = 0; r < n; r++) {
      total[place[r]!]! += error[r]!;
      rows[place[r]!]! += 1;
    }
    tree.forEach((node, k) => (node.value = (o.rate * total[k]!) / (rows[k]! + RIDGE)));
    for (let r = 0; r < n; r++) error[r]! -= tree[place[r]!]!.value;
    forest.push(tree);
  }
  return {
    predict: (row) => {
      let sum = base;
      for (const tree of forest) {
        let k = 0;
        while (!tree[k]!.leaf) k = 2 * k + (bins[tree[k]!.column]![row]! <= tree[k]!.bin ? 1 : 2);
        sum += tree[k]!.value;
      }
      return sum;
    },
  };
}
