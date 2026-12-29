import { readFileSync } from 'node:fs';
import { decimal } from '../../../packages/core/src/index.ts';
import { BtcSwings, catalogStrategy, compileStrategy, type CompiledStrategy } from '../../../packages/strategies/src/index.ts';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { engineRun } from './existing.ts';
import { DAY } from './stats.ts';

/**
 * Agents 12: the strategy (version 2 below) that opens only while Bitcoin is calm against the trades of research 17, one by one.
 * `node src/a12-proof.ts breakout BTC`. The trades of version 1 must not have changed; version 2 must make all those opened when calm, unless it
 * still holds a position of its own, and nothing when agitated. With `free` at the end both run without the pause after four losses and the loss
 * limits, which also make them differ: then nothing is left to explain.
 */
const [strategy, coin, free] = process.argv.slice(2) as [string, string, string | undefined];
type Trade = { side: string; open: number; close: number; entry: number; net: number };
const research = (JSON.parse(readFileSync(new URL(`../output/r17/trades-${strategy}-${coin}-1.json`, import.meta.url), 'utf8')) as { trades: Trade[] }).trades;
const first = coin === 'SOL' ? Date.UTC(2021, 0, 1) : Date.UTC(2020, 3, 1);
const periods = Array.from({ length: 7 }, (_, i) => 2020 + i)
  .filter((y) => Date.UTC(y + 1, 0, 1) > first)
  .map((y): [number, number] => [Math.max(first, Date.UTC(y, 0, 1)), Math.min(Date.UTC(2026, 11, 23), Date.UTC(y + 1, 0, 1))]);
const definitionOf = (id: string): CompiledStrategy => {
  const compiled = catalogStrategy(id);
  if (free === undefined) return compiled;
  return compileStrategy({ ...compiled.definition, protections: { maxDailyLossBps: 10_000, maxTotalLossBps: 10_000 } });
};
const run = (id: string): Trade[] =>
  engineRun(strategy, coin, periods, 1, definitionOf(id)).flatMap((p) => p.trades.map((t) => ({ side: t.side, open: t.openedAt, close: t.closedAt, entry: Number(t.entryPrice), net: Number(t.net) })));
const swings = new BtcSwings(dailyCloses('BTC', resample(fiveMinutes('BTC'), DAY)).map(([t, c]) => ({ start: new Date(t), close: decimal(c.toFixed(8)) })));
const calm = (t: Trade): boolean => swings.at(t.open)?.state === 'calm';
/** Not its price: the slippage depends on the size, and the two versions have different gains behind them. */
const key = (t: Trade): string => `${t.side} ${t.open} ${t.close}`;
const [one, two] = [run(strategy), run(`${strategy}-calm`)];
const same = one.length === research.length && one.every((t, i) => key(t) === key(research[i]!) && t.entry === research[i]!.entry && Math.abs(t.net - research[i]!.net) < 1e-6);
const expected = one.filter(calm);
const made = new Set(two.map(key));
const missing = expected.filter((t) => !made.has(key(t)));
const held = missing.filter((t) => two.some((o) => o.open < t.open && o.close >= t.open));
const wanted = new Set(expected.map(key));
const extra = two.filter((t) => !wanted.has(key(t)));
const sum = (ts: Trade[]): string => `${ts.length} trades, ${(ts.reduce((s, t) => s + t.net / 10, 0) / Math.max(1, ts.length)).toFixed(3)}% each`;
console.log(
  [
    `${strategy} ${coin}: version 1 as in research 17: ${same} (${one.length})`,
    `calm in v1 ${sum(expected)}, agitated ${sum(one.filter((t) => !calm(t)))}`,
    `version 2: ${sum(two)}, opened while agitated ${two.filter((t) => !calm(t)).length}`,
    `v1's calm trades found in v2 ${expected.length - missing.length}, missing ${missing.length} (v2 already holding ${held.length})`,
    `only in v2 ${extra.length}, of which v1 was holding ${extra.filter((t) => one.some((o) => o.open < t.open && o.close >= t.open)).length}`,
  ].join('\n  '),
);
const alone = extra.filter((t) => !one.some((o) => o.open < t.open && o.close >= t.open));
for (const [what, t] of [...missing.filter((m) => !held.includes(m)).map((t) => ['missing', t] as const), ...alone.map((t) => ['extra', t] as const)].slice(0, 12)) console.log('   to explain:', what, t.side, new Date(t.open).toISOString(), new Date(t.close).toISOString());
