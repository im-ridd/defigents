import { decimal } from '../../../packages/core/src/index.ts';
import { BtcSwings, catalogStrategy, compileStrategy, followIdea, lookForIdeas, startOf, type IdeaSignal } from '../../../packages/strategies/src/index.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { engineRun } from './existing.ts';
import { DAY } from './stats.ts';

/**
 * Agents 14-1: the breakout ideas of the app, one at a time on a coin, against the trades of the same strategy in the backtest, without its
 * money rules (pause after four losses, loss limits), on the same candles. `node src/a14-breakouts.ts breakout|nearest-level BTC`
 */
const [signal, coin] = process.argv.slice(2) as [IdeaSignal, string];
const id = signal === 'breakout' ? 'breakout-calm' : 'support-resistance-calm';
const HOUR = 3_600_000;
const compiled = catalogStrategy(id);
const free = compileStrategy({ ...compiled.definition, protections: { maxDailyLossBps: 10_000, maxTotalLossBps: 10_000 } });
const from = Date.UTC(2022, 0, 1);
const trades = engineRun(id.replace('-calm', ''), coin, [[from, Date.UTC(2026, 11, 23)]], 1, free).flatMap((p) => p.trades);
const swings = new BtcSwings(dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY)).map(([t, c]) => ({ start: new Date(t), close: decimal(c.toFixed(8)) })));
const bars = resample(fiveMinutes(coin), HOUR).map(({ t, o, h, l, c, v }) => ({ time: t, open: o, high: h, low: l, close: c, volume: v }));
const look = lookForIdeas(signal, coin, bars, swings);
const [long, short] = [look.candlesFor('long'), look.candlesFor('short')];
const place = new Map(bars.map((b, i) => [b.time, i]));
const mine: { side: string; open: number; close: number; result: number; why: string }[] = [];
let busy = 0;
for (const { plan, atr } of look.all()) {
  if (plan.at < from || plan.at < busy) continue;
  const { result } = followIdea(plan, startOf(plan, atr), (plan.side === 'long' ? long : short).slice(place.get(plan.at - HOUR)! + 1), HOUR);
  if (result === null) break;
  busy = result.at;
  mine.push({ side: plan.side, open: plan.at, close: result.at, result: result.result, why: result.ending });
}
const hour = (t: number): number => Math.floor(t / HOUR);
const theirs = new Map(trades.map((t) => [`${t.side} ${hour(t.openedAt)}`, t]));
const both = mine.filter((m) => theirs.has(`${m.side} ${hour(m.open)}`));
const close = both.filter((m) => Math.abs(m.close - theirs.get(`${m.side} ${hour(m.open)}`)!.closedAt) <= HOUR);
const mean = (v: number[]): string => (v.reduce((a, b) => a + b, 0) / v.length).toFixed(3);
console.log(`${signal} ${coin}: app ${mine.length}, backtest ${trades.length}, same entry ${both.length}, of which same ending hour ${close.length}; mean result of the app ${mean(mine.map((m) => m.result))}, won ${((100 * mine.filter((m) => m.result > 0).length) / mine.length).toFixed(0)}%, backtest net ${mean(trades.map((t) => Number(t.net) / 10))}%`);
