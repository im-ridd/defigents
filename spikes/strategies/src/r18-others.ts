import { readdirSync, readFileSync } from 'node:fs';
import { FAMILIES, gate, load, MAJORS, play, Rules, type Bars, type Family, type Frame } from './r18.ts';
import { tOf, type Row } from './r18-grid.ts';

/** Research 18: the versions chosen on 2020-2023 against today's, on other coins and traditional markets. `node src/r18-others.ts` */
interface Version { label: string; family: Family; tf: Frame; p: number[] }
interface Result { n: number; net: number; twice: number; free: number; weekly: Map<number, number> }
const picks = JSON.parse(readFileSync(new URL('../output/r18/picks.json', import.meta.url), 'utf8')) as Record<Family, Row>;
const versions: Version[] = [
  ...(Object.keys(FAMILIES) as Family[]).map((family) => ({ label: 'chosen', family, tf: picks[family].tf, p: picks[family].p })),
  { label: 'today', family: 'breakout', tf: '1h', p: [72, 1 / 3, 2, 6, 1, 1] },
  { label: 'today', family: 'levels', tf: '1h', p: [20, 48, 2, 6, 1, 1] },
  { label: 'today', family: 'trend', tf: '4h', p: [2, 2.5, 3, 1, 1] },
];
const SPLIT = Date.UTC(2024, 0, 1) / 86_400_000;
const files = readdirSync(new URL('../output/r18/bars/', import.meta.url));
const tags = (start: string) => files.filter((f) => f.startsWith(start) && f.endsWith('-1h.f64')).map((f) => f.slice(0, -7));
const GROUPS: Record<string, string[]> = { majors: MAJORS, coins: tags('coin-'), traditional: tags('trad-') };

function run(b: Bars, v: Version, from: number): Result {
  const k = FAMILIES[v.family].signal.length;
  const out: Result = { n: 0, net: 0, twice: 0, free: 0, weekly: new Map() };
  play(b, new Rules(b).signals(v.family, v.p.slice(0, k)), gate(b, v.p.at(-1)!), v.p[k]!, v.p[k + 1]!, v.p[k + 2]!, (j, _, __, gross, cost, paid) => {
    if (b.day[j]! < from) return;
    const net = 100 * (gross - cost - paid);
    const week = Math.floor(b.day[j]! / 7);
    out.n++;
    out.net += net;
    out.twice += net - 100 * cost;
    out.free += 100 * gross;
    out.weekly.set(week, (out.weekly.get(week) ?? 0) + net);
  });
  return out;
}
const pooled = (rs: Result[]) => {
  const all = new Map<number, number>();
  for (const r of rs) for (const [w, x] of r.weekly) all.set(w, (all.get(w) ?? 0) + x);
  return all;
};
const t = (m: Map<number, number>) => {
  const [a, z] = [Math.min(...m.keys()), Math.max(...m.keys())];
  return tOf(Float64Array.from({ length: z - a + 1 }, (_, i) => m.get(a + i) ?? 0), 0, z - a + 1);
};
const f = (x: number, d = 3) => x.toFixed(d).padStart(7);
for (const [group, names] of Object.entries(GROUPS)) {
  for (const [part, from] of [['all', 0], ['2024-26', SPLIT]] as const) {
    if (group === 'majors' && part === 'all') continue;
    console.log(`\n=== ${group}, ${part}, ${names.length} markets: per trade net, costs doubled, without costs or financing; t of the weeks; markets in profit`);
    const kept = new Map<string, Map<number, number>>();
    for (const v of versions) {
      const rs = names.map((n) => run(load(n, v.tf), v, from)).filter((r) => r.n > 0);
      const n = rs.reduce((s, r) => s + r.n, 0);
      const per = (key: 'net' | 'twice' | 'free') => f(rs.reduce((s, r) => s + r[key], 0) / n);
      const weeks = pooled(rs);
      kept.set(`${v.label} ${v.family}`, weeks);
      console.log(`${v.label.padEnd(6)} ${v.family.padEnd(9)} ${v.tf.padEnd(3)} n ${String(n).padStart(6)} net ${per('net')} twice ${per('twice')} free ${per('free')} t ${f(t(weeks), 2)} up ${rs.filter((r) => r.net > 0).length}/${rs.length}, free up ${rs.filter((r) => r.free > 0).length} total per market ${f(rs.reduce((s, r) => s + r.net, 0) / rs.length, 1)}`);
    }
    for (const family of ['breakout', 'levels', 'trend']) {
      const gap = new Map(kept.get(`chosen ${family}`)!);
      for (const [w, x] of kept.get(`today ${family}`)!) gap.set(w, (gap.get(w) ?? 0) - x);
      console.log(`  chosen minus today, ${family}: t ${f(t(gap), 2)}`);
    }
  }
}
