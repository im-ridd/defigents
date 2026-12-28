import { writeFileSync } from 'node:fs';
import { FAMILIES, FRAMES, gate, LIMITS, load, MAJORS, play, Rules, type Axis, type Bars, type Family, type Frame } from './r18.ts';

/**
 * Research 18: every version of a family on BTC, ETH and SOL. `node src/r18-grid.ts <family> [real|fake seed] [15m,...]`
 * writes output/r18/grid-<family>.json; with a seed it only prints the best zone found in that made-up history.
 */
const FIRST = Math.floor(Date.UTC(2020, 0, 1) / 86_400_000);
const LAST = Math.floor(Date.UTC(2026, 11, 22) / 86_400_000);
const SPLIT = Math.floor(Date.UTC(2024, 0, 1) / 86_400_000);
const week = (day: number) => Math.floor((day - FIRST) / 7);
const WEEKS = week(LAST) + 1;
const HALF = week(SPLIT);
const YEAR_OF = Uint8Array.from({ length: LAST - FIRST + 2 }, (_, d) => new Date((FIRST + d) * 86_400_000).getUTCFullYear() - 2020);

export interface Row {
  tf: Frame;
  /** Position on every axis: the signal's, stop, trail, way, limit (-1 without the phase). */
  at: number[];
  p: number[];
  /** First and second part: trades, t of the weekly results, sum of the net and of the net with costs doubled (percent of the capital). */
  n: [number, number];
  t: [number, number];
  net: [number, number];
  twice: [number, number];
  free: [number, number];
  years: number[];
}

export function tOf(x: Float64Array, a: number, z: number): number {
  let [s, q] = [0, 0];
  for (let i = a; i < z; i++) {
    s += x[i]!;
    q += x[i]! * x[i]!;
  }
  const n = z - a;
  const sd = Math.sqrt((q - (s * s) / n) / (n - 1));
  return sd > 0 ? (s / n / sd) * Math.sqrt(n) : 0;
}

function* product(axes: readonly Axis[], at: number[] = []): Generator<number[]> {
  if (at.length === axes.length) return yield at;
  for (let i = 0; i < axes[at.length]!.values.length; i++) yield* product(axes, [...at, i]);
}

export function measure(markets: readonly { b: Bars; rules: Rules }[], family: Family, tf: Frame, at: number[], p: number[], opens: readonly Uint8Array[]): Row {
  const k = FAMILIES[family].signal.length;
  const [weekly, years] = [new Float64Array(WEEKS + 1), new Array<number>(7).fill(0)];
  const row: Row = { tf, at, p, n: [0, 0], t: [0, 0], net: [0, 0], twice: [0, 0], free: [0, 0], years };
  markets.forEach(({ b, rules }, m) => {
    play(b, rules.signals(family, p.slice(0, k)), opens[m]!, p[k]!, p[k + 1]!, p[k + 2]!, (j, _, __, gross, cost, paid) => {
      const day = b.day[j]!;
      const net = (100 * (gross - cost - paid)) / markets.length;
      const part = day < SPLIT ? 0 : 1;
      weekly[week(day)]! += net;
      years[YEAR_OF[day - FIRST]!]! += net;
      row.n[part]++;
      row.net[part] += net;
      row.twice[part] += net - (100 * cost) / markets.length;
      row.free[part] += (100 * gross) / markets.length;
    });
  });
  row.t = [tOf(weekly, 0, HALF), tOf(weekly, HALF, WEEKS)];
  return row;
}

export function grid(family: Family, prefix = '', phases = true, frames: readonly Frame[] = FRAMES): Row[] {
  const f = FAMILIES[family];
  const axes = [...f.signal, f.stop, f.trail, f.way];
  const rows: Row[] = [];
  for (const tf of frames) {
    const markets = MAJORS.map((c) => load(prefix + c, tf)).map((b) => ({ b, rules: new Rules(b) }));
    // Signals are made once for each choice and shared by stops, trails and limits.
    for (const { rules } of markets) {
      const made = new Map<string, ReturnType<Rules['signals']>>();
      const fresh = rules.signals.bind(rules);
      rules.signals = (name, p) => {
        const key = p.join();
        if (!made.has(key)) {
          made.clear();
          made.set(key, fresh(name, p));
        }
        return made.get(key)!;
      };
    }
    const limits = [...LIMITS.values.map((v, i) => [i, f.calm ? v : -v] as const), ...(phases ? [[-1, 0] as const] : [])].map(([i, v]) => ({ i, opens: markets.map(({ b }) => gate(b, v)), v }));
    for (const at of product(axes)) {
      const p = at.map((i, a) => axes[a]!.values[i]!);
      for (const { i, opens, v } of limits) rows.push(measure(markets, family, tf, [...at, i], [...p, v], opens));
    }
  }
  return rows;
}

/** The mean t of a version and of its neighbours, and how many of them earn with costs doubled; `part` is the one the choice may see. */
export function zones(family: Family, rows: readonly Row[], part: 0 | 1): { row: Row; zone: number; good: number }[] {
  const f = FAMILIES[family];
  const axes = [...f.signal, f.stop, f.trail, f.way, LIMITS];
  const byKey = new Map(rows.map((r) => [`${r.tf}|${r.at.join()}`, r]));
  return rows
    .filter((r) => r.at.at(-1) !== -1 && r.n[part] >= (r.tf === '1d' ? 40 : 100))
    .map((row) => {
      const near = [row];
      axes.forEach((a, k) => {
        if (!a.ordered) return;
        for (const s of [-1, 1]) {
          if (row.at[k]! + s < 0) continue;                       // -1 on the last axis means "without the phase"
          const other = byKey.get(`${row.tf}|${row.at.map((v, i) => (i === k ? v + s : v)).join()}`);
          if (other) near.push(other);
        }
      });
      return { row, zone: near.reduce((s, r) => s + r.t[part], 0) / near.length, good: near.filter((r) => r.twice[part] > 0).length / near.length };
    })
    .filter((z) => z.good >= 0.8)
    .sort((a, b) => b.zone - a.zone);
}

if (import.meta.main) {
  const [family, seed, only] = process.argv.slice(2) as [Family, string?, string?];
  if (seed && seed !== 'real') {
    const best = zones(family, grid(family, `fake${seed}-`, false), 0)[0];
    console.log(`${family}|${seed}|${(best?.zone ?? 0).toFixed(3)}|${(best?.row.t[1] ?? 0).toFixed(3)}`);
  } else {
    const rows = grid(family, '', true, only ? (only.split(',') as Frame[]) : FRAMES);
    writeFileSync(new URL(`../output/r18/grid-${family.replace(' ', '-')}${only ? `-${only.replace(',', '-')}` : ''}.json`, import.meta.url), JSON.stringify(rows));
    console.log(family, rows.length);
  }
}
