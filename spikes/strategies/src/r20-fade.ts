import { readdirSync, readFileSync } from 'node:fs';
import { MAJORS } from './r18.ts';
import { BOTS, ready, type Ready } from './r19.ts';

/** Research 20, idea B on prices already used: at a break, in an agitated market that is not calming down, take the other side. `node src/r20-fade.ts` */
const FAST = JSON.parse(readFileSync(new URL('../output/r20/fast.json', import.meta.url), 'utf8')) as Record<string, number>;
const SPLIT = Date.UTC(2024, 0, 1) / 86_400_000;
const MAKER = 1.5e-4;
export interface Fade { bot: number; stop: number; target: number; hours: number; trend: boolean }
export interface Trade { day: number; coin: string; net: number; twice: number; free: number; risk: number }

/** Returns in percent of the position's value, one position at a time. */
export function fade({ b, short: s, signals }: Ready, f: Fade, on: (day: number) => boolean): Trade[] {
  const { long, short } = signals[f.bot]!;
  const out: Trade[] = [];
  for (let i = 1; i < b.n - 1; i++) {
    const atr = b.atr[i]!;
    const up = long[i] === 1 && (!f.trend || b.way[i]! > 0);
    const down = short[i] === 1 && (!f.trend || b.way[i]! < 0);
    if ((!up && !down) || !(atr > 0) || b.live[i] === 0 || !on(b.day[i]!)) continue;
    const side = up ? -1 : 1;
    const entry = b.o[i + 1]!;
    const [goal, stop] = [entry + side * f.target * atr, entry - side * f.stop * atr];
    const last = Math.min(b.n - 1, i + 1 + f.hours);
    let [price, cost, j] = [b.o[last]!, 2 * b.cost, last];
    const end = s.from[last]!;
    for (let k = s.from[i + 1]!; k < end; k++) {
      const [top, low] = side > 0 ? [s.h[k]!, s.l[k]!] : [s.l[k]!, s.h[k]!];
      if (side * (stop - low) >= 0) {
        price = side > 0 ? Math.min(s.o[k]!, stop) : Math.max(s.o[k]!, stop);
        cost = 2.5 * b.cost;
      } else if (side * (top - goal * (1 + side * 1e-4)) >= 0) {
        price = goal;
        cost = b.cost + MAKER;
      } else continue;
      while (s.from[j - 1]! > k) j--;
      break;
    }
    const free = (side * (price - entry)) / entry;
    const paid = side > 0 ? b.paidLong[j]! - b.paidLong[i + 1]! : b.paidShort[j]! - b.paidShort[i + 1]!;
    out.push({ day: b.day[i + 1]!, coin: b.name, net: 100 * (free - cost - paid), twice: 100 * (free - 2 * cost - paid), free: 100 * free, risk: (100 * f.stop * atr) / entry });
    i = Math.max(i, j - 1);
  }
  return out;
}
const mean = (x: number[]) => x.reduce((a, v) => a + v, 0) / x.length;
/** t of the mean, the trades of one day counting as one. */
const tOf = (x: Trade[]) => {
  const m = mean(x.map((t) => t.net));
  const days = new Map<number, number>();
  for (const t of x) days.set(t.day, (days.get(t.day) ?? 0) + t.net - m);
  return (m * x.length) / Math.sqrt([...days.values()].reduce((a, v) => a + v * v, 0));
};
export const show = (x: Trade[]) => (x.length < 20 ? `n ${x.length}`.padEnd(38) : `n ${String(x.length).padStart(4)} ${mean(x.map((t) => t.net)).toFixed(2).padStart(6)} free ${mean(x.map((t) => t.free)).toFixed(2).padStart(6)} t ${tOf(x).toFixed(2).padStart(5)}`);
export const coins = readdirSync(new URL('../output/r18/bars/', import.meta.url)).filter((f) => f.startsWith('coin-') && f.endsWith('-fast.f64')).map((f) => f.slice(0, -9));
export const [big, small] = [MAJORS.map((c) => ready(c)), coins.map((c) => ready(c))];
const ratio = new Map<number, number>();
big[0]!.b.day.forEach((d, i) => ratio.set(d, big[0]!.b.ratio[i]!));
export const wild = (d: number) => ratio.get(d)! > 1 && FAST[d]! >= 0.8;
const calm = (d: number) => ratio.get(d)! <= 1;
export const won = (x: Trade[]) => ((100 * x.filter((t) => t.net > 0).length) / x.length).toFixed(0);
if (import.meta.main)
  for (const bot of [0, 1])
    for (const trend of [true, false])
      for (const [stop, target] of [[2, 1], [2, 2], [4, 1], [4, 2], [4, 4], [6, 2], [6, 4]] as const)
        for (const hours of [12, 48]) {
          const f: Fade = { bot, stop, target, hours, trend };
          const [m, c, q] = [big.flatMap((r) => fade(r, f, wild)), small.flatMap((r) => fade(r, f, wild)), big.flatMap((r) => fade(r, f, calm))];
          console.log(`${BOTS[bot]!.name.padEnd(8)} ${trend ? 'trend' : 'all  '} stop ${stop} target ${target} ${hours}h | majors 20-23 ${show(m.filter((t) => t.day < SPLIT))} 24-26 ${show(m.filter((t) => t.day >= SPLIT))} won ${won(m)}% | coins ${show(c)} | calm ${show(q)}`);
        }
