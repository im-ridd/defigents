import { readFileSync } from 'node:fs';
import { BtcSwings, followIdea, lookForIdeas, rangeBreaks, startOf, type Bar, type NewIdea } from '../../../packages/strategies/src/index.ts';

/**
 * Agents 14-1: the range break of the app against the one of research 25, one by one, on the same candles: same candle, same side, same
 * ending. Then what the app does and the research did not: only the last 999 candles are read, and one idea at a time is open on a coin.
 * `python src/a14_export.py` first, then `node src/a14-proof.ts`.
 */
interface Coin { cost: number; bars: number[][]; breaks: [number, number, number, number][] }
const data = JSON.parse(readFileSync(new URL('../output/r25/a14.json', import.meta.url), 'utf8')) as Record<string, Coin>;
const FOUR = 4 * 3_600_000;
const none = new BtcSwings([]);
let [same, onlyResearch, onlyApp, endings, windowed, windows, quiet, quietChecked] = [0, 0, 0, 0, 0, 0, 0, 0];
let worst = 0;
const alone: number[] = [];
const every: number[] = [];
const mean = (v: number[]): string => (v.reduce((a, b) => a + b, 0) / v.length).toFixed(3);
for (const [coin, { bars: rows, breaks }] of Object.entries(data)) {
  const bars: Bar[] = rows.map(([time, open, high, low, close]) => ({ time: time!, open: open!, high: high!, low: low!, close: close!, volume: 1 }));
  const place = new Map(bars.map((b, i) => [b.time, i]));
  const look = lookForIdeas('range-break', coin, bars, none);
  const candles = look.candlesFor('long');
  // The research leaves out the first 300 candles and the last 73, whose end is not known.
  const mine = new Map(look.all().filter(({ plan }) => { const i = place.get(plan.at - FOUR)!; return i >= 300 && i + 1 + 72 < bars.length; }).map((n): [string, NewIdea] => [`${n.plan.at - FOUR} ${n.plan.side === 'long' ? 1 : -1}`, n]));
  const found = new Set<string>();
  for (const [t, side, gross, held] of breaks) {
    const key = `${t} ${side}`;
    const idea = mine.get(key);
    if (idea === undefined) { onlyResearch += 1; continue; }
    same += 1; found.add(key);
    const i = place.get(t)!;
    const { result } = followIdea(idea.plan, startOf(idea.plan, null), candles.slice(i + 1), FOUR);
    const length = (result!.at - idea.plan.at) / FOUR;
    const theirs = Math.min(held + 1, 72);
    const made = Math.log(result!.price / idea.plan.entry) * side;
    if (length === theirs) endings += 1;
    worst = Math.max(worst, length === theirs ? Math.abs(made - gross) : 0);
    // Seen by the app: the last 999 candles only, this one the last.
    windows += 1;
    if (lookForIdeas('range-break', coin, bars.slice(Math.max(0, i - 998), i + 1), none).latest?.plan.side === idea.plan.side) windowed += 1;
  }
  onlyApp += [...mine.keys()].filter((k) => !found.has(k)).length;
  // On some other candles the app must stay quiet.
  const at = new Set(rangeBreaks(bars).map((b) => b.index));
  for (let i = 1200; i < bars.length; i += 397) if (!at.has(i)) { quietChecked += 1; if (lookForIdeas('range-break', coin, bars.slice(i - 998, i + 1), none).latest === null) quiet += 1; }
  let busy = 0;
  for (const idea of [...mine.values()].sort((a, b) => a.plan.at - b.plan.at)) {
    const { result } = followIdea(idea.plan, startOf(idea.plan, null), candles.slice(place.get(idea.plan.at - FOUR)! + 1), FOUR);
    const r = result!.result;
    every.push(r);
    if (idea.plan.at < busy) continue;
    busy = result!.at; alone.push(r);
  }
}
console.log(`same signals ${same}, only in the research ${onlyResearch}, only in the app ${onlyApp}`);
console.log(`same ending candle ${endings} of ${same}, largest difference of the result ${(worst * 100).toFixed(3)}%`);
console.log(`found from the last 999 candles ${windowed} of ${windows}; quiet where nothing happened ${quiet} of ${quietChecked}`);
console.log(`mean result: all ${mean(every)} (${every.length}), one at a time ${mean(alone)} (${alone.length}), won ${((100 * alone.filter((r) => r > 0).length) / alone.length).toFixed(1)}%`);
