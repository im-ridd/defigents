import { readFileSync, writeFileSync } from 'node:fs';
import { FAMILIES, FRAMES, type Family } from './r18.ts';
import { zones, type Row } from './r18-grid.ts';

/** Research 18: the picture of the grid, the choice on 2020-2023 and its check on 2024-2026. `node src/r18-choose.ts` */
const median = (x: number[]) => [...x].sort((a, b) => a - b)[x.length >> 1] ?? NaN;
const f2 = (x: number) => x.toFixed(2).padStart(6);
const TODAY: Partial<Record<Family, [string, number[]]>> = { breakout: ['1h', [3, 1, 1, 1, 1, 1]], levels: ['1h', [1, 1, 1, 1, 1, 1]] };
export const say = (r: Row) =>
  `${r.tf} ${r.p.map((x) => +x.toFixed(2)).join('/')} | 20-23 n ${r.n[0]} t ${f2(r.t[0])} net ${f2(r.net[0])} | 24-26 n ${r.n[1]} t ${f2(r.t[1])} net ${f2(r.net[1])} twice ${f2(r.twice[1])} | years ${r.years.map((y) => y.toFixed(0)).join(' ')}`;
const picks: Record<string, Row> = {};
for (const family of Object.keys(FAMILIES) as Family[]) {
  const rows = JSON.parse(readFileSync(new URL(`../output/r18/grid-${family.replace(' ', '-')}.json`, import.meta.url), 'utf8')) as Row[];
  console.log(`\n=== ${family} (${FAMILIES[family].calm ? 'calm' : 'agitated'}), ${rows.length} runs: median t of all the versions, first part / second part, and share in profit over the seven years`);
  for (const tf of FRAMES) {
    const of = (limit: number) => rows.filter((r) => r.tf === tf && r.at.at(-1) === limit && r.n[0] + r.n[1] > 0);
    const cell = (x: Row[]) => `${f2(median(x.map((r) => r.t[0])))}/${f2(median(x.map((r) => r.t[1])))} ${((100 * x.filter((r) => r.net[0] + r.net[1] > 0).length) / x.length).toFixed(0).padStart(3)}%`;
    const z = zones(family, rows.filter((r) => r.tf === tf), 0)[0];
    console.log(`${tf.padEnd(4)} always ${cell(of(-1))} | 0.8 ${cell(of(0))} | 1 ${cell(of(1))} | 1.2 ${cell(of(2))} | best zone ${z ? `${z.zone.toFixed(2)} then t ${z.row.t[1].toFixed(2)}` : 'none'}`);
  }
  const [first, second] = [zones(family, rows, 0), zones(family, rows, 1)];
  first.slice(0, 5).forEach((z) => console.log(`  zone ${z.zone.toFixed(2)} good ${(100 * z.good).toFixed(0)}% ${say(z.row)}`));
  if (first[0]) picks[family] = first[0].row;
  if (second[0]) console.log(`  chosen on 24-26: zone ${second[0].zone.toFixed(2)} ${say(second[0].row)}`);
  // Does the order of the versions repeat from one part to the other?
  const both = rows.filter((r) => r.at.at(-1) === 1 && r.n[0] >= 40 && r.n[1] >= 30);
  const rank = (x: number[]) => { const o = x.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]); const out: number[] = []; o.forEach(([, i], k) => (out[i] = k)); return out; };
  const [a, b] = [rank(both.map((r) => r.t[0])), rank(both.map((r) => r.t[1]))];
  const m = (a.length - 1) / 2;
  console.log(`  rank correlation between the parts ${(a.reduce((s, v, i) => s + (v - m) * (b[i]! - m), 0) / a.reduce((s, v) => s + (v - m) ** 2, 0)).toFixed(2)} on ${both.length}`);
  const today = TODAY[family];
  if (today) console.log(`  today with the filter: ${say(rows.find((r) => r.tf === today[0] && r.at.join() === today[1].join())!)}`);
}
writeFileSync(new URL('../output/r18/picks.json', import.meta.url), JSON.stringify(picks));
