import { readdirSync } from 'node:fs';
import { MAJORS } from './r18.ts';
import { BOTS, DAYS, FIRST_DAY, ready, run, type Method, type Outcome } from './r19.ts';
import { near, VERSIONS, type Version } from './r19-methods.ts';

/** Research 19: the choice on 2020-2023, then the chosen ones against today's method everywhere else. `node src/r19-judge.ts`
 * With labels after it, a look at those versions instead of the chosen ones: it explains, it proves nothing. */
const at = (y: number) => Math.floor(Date.UTC(y, 0, 1) / 86_400_000) - FIRST_DAY;
type Span = readonly [number, number];
const [CHOICE, CHECK, WHOLE, EVER]: Span[] = [[at(2020), at(2024)], [at(2024), at(2027) - 7], [at(2020), at(2027) - 7], [at(2011), at(2027) - 7]];
/** One bot on a group of markets: daily result as the mean (or sum) of the markets, and its trades. */
interface Track { gross: Float64Array; cost: Float64Array; paid: Float64Array; trades: Outcome['trades'] }
const files = readdirSync(new URL('../output/r18/bars/', import.meta.url));
const tags = (start: string) => files.filter((f) => f.startsWith(start) && f.endsWith('-fast.f64')).map((f) => f.slice(0, -9));

function tracks(names: readonly string[], methods: readonly Method[]): Track[][] {
  const out = methods.map(() => BOTS.map((): Track => ({ gross: new Float64Array(DAYS), cost: new Float64Array(DAYS), paid: new Float64Array(DAYS), trades: [] })));
  for (const name of names) {
    const market = ready(name);
    methods.forEach((m, v) => BOTS.forEach((_, bot) => {
      const got = run(market, bot, m);
      const sum = out[v]![bot]!;
      for (const key of ['gross', 'cost', 'paid'] as const) for (let d = 0; d < DAYS; d++) sum[key][d]! += got[key][d]! / names.length;
      sum.trades.push(...got.trades);
    }));
  }
  return out;
}
const daily = (t: Track, costs = 1) => t.gross.map((g, d) => (costs === 0 ? g : g - costs * t.cost[d]! - t.paid[d]!));
const cut = (x: Float64Array, [a, z]: Span) => x.subarray(a, z);
const weeks = (x: Float64Array) => Float64Array.from({ length: Math.floor(x.length / 7) }, (_, w) => x.subarray(w * 7, w * 7 + 7).reduce((s, v) => s + v, 0));
const total = (x: Float64Array) => x.reduce((s, v) => s + v, 0);
const sd = (x: Float64Array) => { const m = total(x) / x.length; return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1)); };
const tOf = (x: Float64Array) => { const s = sd(x); return s > 0 ? (total(x) / x.length / s) * Math.sqrt(x.length) : 0; };
const fall = (x: Float64Array) => { let [sum, top, worst] = [0, 0, 0]; for (const v of x) { sum += v; top = Math.max(top, sum); worst = Math.max(worst, top - sum); } return worst; };
/** The new results brought to the swings of today's ones, minus today's. */
const gap = (mine: Float64Array, now: Float64Array, span: Span) => {
  const [a, b] = [cut(mine, span), cut(now, span)];
  const k = sd(weeks(b)) / sd(weeks(a));
  return a.map((v, d) => k * v - b[d]!);
};
const both = (t: Track[], costs = 1) => { const [a, b] = t.map((x) => daily(x, costs)); return a!.map((v, d) => v + b![d]!); };
const f = (x: number, d = 2) => x.toFixed(d).padStart(d + 5);
const line = (t: Track, span: Span) => {
  const x = cut(daily(t), span);
  const trades = t.trades.filter((r) => r.day - FIRST_DAY >= span[0] && r.day - FIRST_DAY < span[1]);
  const won = trades.filter((r) => r.net > 0).length / trades.length;
  return `n ${String(trades.length).padStart(5)} won ${(100 * won).toFixed(0)}% net ${f(total(x), 1)} twice ${f(total(cut(daily(t, 2), span)), 1)} t ${f(tOf(weeks(x)))} fall ${f(fall(x), 1)} gain/fall ${f(total(x) / fall(x))}`;
};

const methods: Method[] = [{}, ...VERSIONS.map((v) => v.m)];
const majors = tracks(MAJORS, methods);
const now = majors[0]!;
const score = (v: Version, span: Span) => { const t = majors[VERSIONS.indexOf(v) + 1]!; return (tOf(weeks(cut(daily(t[0]!), span))) + tOf(weeks(cut(daily(t[1]!), span)))) / 2; };
const nowScore = (span: Span) => (tOf(weeks(cut(daily(now[0]!), span))) + tOf(weeks(cut(daily(now[1]!), span)))) / 2;
const zone = (v: Version, span: Span) => { const n = near(v); return n.reduce((s, o) => s + score(o, span), 0) / n.length; };
console.log(`today's method: mean t ${nowScore(CHOICE).toFixed(2)} then ${nowScore(CHECK).toFixed(2)}`);
const chosen: Version[] = [];
for (const way of ['two steps', 'fine entry', 'part closed', 'trailing'] as const) {
  const list = VERSIONS.filter((v) => v.way === way).sort((a, b) => zone(b, CHOICE) - zone(a, CHOICE));
  console.log(`\n=== ${way}: score of the choice (own t) | 2024-26`);
  list.forEach((v) => console.log(`${v.label.padEnd(34)} ${f(zone(v, CHOICE))} (${f(score(v, CHOICE))}) | ${f(score(v, CHECK))}`));
  chosen.push(list[0]!);
}
if (process.argv.length > 2) chosen.splice(0, 4, ...VERSIONS.filter((v) => process.argv.includes(v.label)));
const labels = ["today's", ...chosen.map((v) => `${v.way}: ${v.label}`), 'control: at once, stop 1 ATR'];
const picked: Method[] = [{}, ...chosen.map((v) => v.m), { stop: 1 }];
const mine = [now, ...chosen.map((v) => majors[VERSIONS.indexOf(v) + 1]!), ...tracks(MAJORS, [{ stop: 1 }])];
for (const [title, span] of [['2024-26', CHECK], ['2020-26', WHOLE]] as const) {
  console.log(`\n=== BTC, ETH, SOL ${title} (percent of the capital)`);
  labels.forEach((label, i) => BOTS.forEach((bot, b) => console.log(`${label.padEnd(46)} ${bot.name.padEnd(8)} ${line(mine[i]![b]!, span)} | at equal swings ${f(total(gap(daily(mine[i]![b]!), daily(now[b]!), span)), 1)} t ${f(tOf(weeks(gap(daily(mine[i]![b]!), daily(now[b]!), span))))} twice ${f(total(gap(daily(mine[i]![b]!, 2), daily(now[b]!, 2), span)), 1)}`)));
}
console.log('\n=== years, both bots together at equal swings: new minus today');
labels.forEach((label, i) => { const g = gap(both(mine[i]!), both(now), WHOLE); const ys = [0, 1, 2, 3, 4, 5, 6].map((y) => total(g.subarray(at(2020 + y) - WHOLE[0], Math.min(g.length, at(2021 + y) - WHOLE[0])))); console.log(`${label.padEnd(46)} ${ys.map((y) => f(y, 1)).join(' ')} better in ${ys.filter((y) => y > 0).length}`); });
for (const [group, names, costs] of [['27 other coins', tags('coin-'), 1], ['11 traditional markets, without costs', tags('trad-'), 0]] as const) {
  const got = tracks(names, picked);
  const span = costs ? WHOLE : EVER;
  console.log(`\n=== ${group} (${names.length})`);
  labels.forEach((label, i) => {
    const [x, y] = [both(got[i]!, costs), both(got[0]!, costs)];
    const g = gap(x, y, span);
    const trades = got[i]!.flatMap((t) => t.trades);
    console.log(`${label.padEnd(46)} n ${trades.length} won ${((100 * trades.filter((t) => t.net > 0).length) / trades.length).toFixed(0)}% total ${f(total(cut(x, span)))} t ${f(tOf(weeks(cut(x, span))))} gain/fall ${f(total(cut(x, span)) / fall(cut(x, span)))} | at equal swings ${f(total(g))} t ${f(tOf(weeks(g)))}, each bot ${[0, 1].map((b) => f(tOf(weeks(gap(daily(got[i]![b]!, costs), daily(got[0]![b]!, costs), span))))).join(' ')}`);
  });
}
