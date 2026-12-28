import { MAJORS } from './r18.ts';
import { ready, run } from './r19.ts';
import { VERSIONS } from './r19-methods.ts';

/** Research 19: on made-up prices without direction, and without costs, no way may earn. `node src/r19-random.ts <seeds>` */
const all = [{ label: "today's", m: {} }, ...VERSIONS];
const kept = all.map(() => [] as number[]);
const days = all.map(() => [] as number[]);
for (const seed of process.argv[2]!.split(','))
  for (const coin of MAJORS) {
    const market = ready(`fake${seed}-${coin}`);
    all.forEach((v, i) => [0, 1].forEach((bot) => {
      const out = run(market, bot, v.m);
      kept[i]!.push(out.gross.reduce((s, x) => s + x, 0) / out.trades.length);
      days[i]!.push(out.trades.length);
    }));
  }
all.forEach((v, i) => {
  // The two bots trade the same made-up history: together they count once.
  const x = kept[i]!.flatMap((y, k, l) => (k % 2 === 0 ? [(y + l[k + 1]!) / 2] : []));
  const mean = x.reduce((s, y) => s + y, 0) / x.length;
  const se = Math.sqrt(x.reduce((s, y) => s + (y - mean) ** 2, 0) / (x.length - 1) / x.length);
  console.log(`${v.label.padEnd(34)} trades ${days[i]!.reduce((s, y) => s + y, 0)} gross per trade ${mean.toFixed(3)} (${(mean / se).toFixed(1)} errors)`);
});
