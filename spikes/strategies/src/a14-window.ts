import { decimal } from '../../../packages/core/src/index.ts';
import { BtcSwings, lookForIdeas, IDEA_RULES, type IdeaSignal } from '../../../packages/strategies/src/index.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { DAY } from './stats.ts';

/** Agents 14-1: are the breakout ideas the same when the app reads only its last 2000 candles? `node src/a14-window.ts breakout BTC` */
const [signal, coin] = process.argv.slice(2) as [IdeaSignal, string];
const HOUR = 3_600_000;
const swings = new BtcSwings(dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY)).map(([t, c]) => ({ start: new Date(t), close: decimal(c.toFixed(8)) })));
const bars = resample(fiveMinutes(coin), HOUR).map(({ t, o, h, l, c, v }) => ({ time: t, open: o, high: h, low: l, close: c, volume: v }));
const whole = new Map(lookForIdeas(signal, coin, bars, swings).all().map((i) => [i.plan.at, i]));
const { candles } = IDEA_RULES[signal];
let [checked, same, wrongStop, extra] = [0, 0, 0, 0];
const look = (end: number): void => {
  const last = bars[end - 1]!;
  const mine = lookForIdeas(signal, coin, bars.slice(end - candles, end), swings).latest;
  const theirs = whole.get(last.time + HOUR);
  if (theirs === undefined) { if (mine !== null) extra += 1; return; }
  checked += 1;
  if (mine?.plan.side !== theirs.plan.side) return;
  same += 1;
  if (Math.abs(mine.plan.stop / theirs.plan.stop - 1) > 1e-6) wrongStop += 1;
};
const places = bars.flatMap((b, i) => (i > candles && whole.has(b.time + HOUR) ? [i + 1] : []));
for (let k = 0; k < 150; k += 1) look(places[Math.floor((k * places.length) / 150)]!);
for (let k = 0; k < 150; k += 1) look(candles + 1 + Math.floor((k * (bars.length - candles - 1)) / 150));
console.log(`${signal} ${coin}: ${same} of ${checked} the same from the last ${candles}, stop different ${wrongStop}, extra ${extra}`);
