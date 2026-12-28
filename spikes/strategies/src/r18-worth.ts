import { readFileSync } from 'node:fs';
import { FRAMES } from './r18.ts';
import { zones, type Row } from './r18-grid.ts';

/** Research 18: how much the choice of the parameters is worth, and how much the calm filter. `node src/r18-worth.ts` */
const median = (x: number[]) => [...x].sort((a, b) => a - b)[x.length >> 1] ?? NaN;
const each = (r: Row, part: 0 | 1) => r.net[part] / r.n[part];
for (const family of ['breakout', 'levels', 'trend'] as const) {
  const rows = JSON.parse(readFileSync(new URL(`../output/r18/grid-${family}.json`, import.meta.url), 'utf8')) as Row[];
  const key = (r: Row) => `${r.tf}|${r.at.slice(0, -1).join()}`;
  const always = new Map(rows.filter((r) => r.at.at(-1) === -1).map((r) => [key(r), r]));
  console.log(`\n=== ${family}`);
  for (const tf of FRAMES) {
    const calm = rows.filter((r) => r.tf === tf && r.at.at(-1) === 1 && r.n[0] > 0 && r.n[1] > 0);
    const out = ([0, 1] as const).map((part) => {
      const rest = calm.map((r) => { const a = always.get(key(r))!; return (a.net[part] - r.net[part]) / (a.n[part] - r.n[part]); });
      return `calm ${median(calm.map((r) => each(r, part))).toFixed(3)} rest ${median(rest).toFixed(3)} calm better ${((100 * calm.filter((r, i) => each(r, part) > rest[i]!).length) / calm.length).toFixed(0)}%`;
    });
    const best = zones(family, calm, 0)[0]?.row;
    const place = best ? (100 * calm.filter((r) => r.t[1] < best.t[1]).length) / calm.length : NaN;
    console.log(`${tf.padEnd(4)} ${out.join(' | ')} | best of 20-23 is better than ${place.toFixed(0)}% of the versions in 24-26`);
  }
}
