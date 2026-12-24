import { readFileSync } from 'node:fs';
import { dailyCloses } from './candles.ts';
import { judgeIdea } from './idea.ts';
import { candles, costOf, ema, follow, fundingOf, HOUR, sma, type Run } from './market.ts';
import { fitLogit } from './logit.ts';
import { average } from './report.ts';
import { DAY, day, mean, std } from './stats.ts';

/**
 * Second round, the ideas that look beyond the price: `node src/run-context.ts R|S|T|U|W`.
 * R funding and open interest, S rebound after liquidations, T ETF flows, U stablecoins, W MVRV.
 */
const read = (name: string) => JSON.parse(readFileSync(new URL(`../output/context/${name}.json`, import.meta.url), 'utf8'));
const bars = candles('BTC', DAY);
const funding = fundingOf('BTC');
const LONG_AGO = day('2020-02-01');
const btc = (want: (t: number, i: number) => number | undefined, k = 1, from = LONG_AGO, paid = true): Run =>
  follow(bars, { want: (i) => want(bars[i]!.t, i) }, { from, bps: 6.5 * k, ...(paid ? { funding } : {}) });

/** The last value of a daily series known at an instant, `lag` days after its own day. */
function known(series: readonly [number, number][], lag: number): (t: number) => number {
  const at = new Map(series);
  return (t) => {
    for (let back = lag; back < lag + 10; back++) if (at.has(t - back * DAY)) return at.get(t - back * DAY)!;
    return NaN;
  };
}

/** Open interest in coins at the end of each day (or at any 5 minutes, for the liquidations). */
function interest(coin: string): Map<number, number> {
  const raw = new Float64Array(new Uint8Array(readFileSync(new URL(`../output/context/${coin}-interest.f64`, import.meta.url))).buffer);
  const out = new Map<number, number>();
  for (let i = 0; i < raw.length; i += 3) if (raw[i + 1]! > 0) out.set(Math.round(raw[i]! / 300_000) * 300_000, raw[i + 1]!);
  return out;
}

// T: the net flows of the last sessions, known two days later.
function flows(sessions: number, below: number, sign = 1, k = 1): Run {
  const rows: { date: string; flow: number | null }[] = etfRows();
  const past = (t: number) => rows.filter((r) => r.flow !== null && Date.parse(r.date) <= t - 2 * DAY).slice(-sessions);
  return btc((t) => {
    const last = past(t);
    if (last.length < sessions) return undefined;
    return sign * (last.reduce((s, r) => s + r.flow!, 0) > 0 ? 1 : below);
  }, k, day('2024-01-19'));
}

function etfRows(): { date: string; flow: number | null }[] {
  const file = read('etf-flows');
  const rows = file.days ?? file.data ?? file.rows ?? file.flows;
  return rows.map((r: any) => ({ date: r.date, flow: r.netFlowUsd ?? null })).sort((a: any, b: any) => (a.date < b.date ? -1 : 1));
}

// U: is the supply of stablecoins growing faster than in the last six months?
function stablecoins(days: number, below = 0, k = 1): Run {
  const supply = known(read('stablecoins'), 1);
  const growth = (t: number) => supply(t) / supply(t - days * DAY) - 1;
  return btc((t) => {
    if (new Date(t).getUTCDay() !== 1) return undefined;
    const usual = mean(Array.from({ length: 180 }, (_, i) => growth(t - i * DAY)));
    return growth(t) > usual ? 1 : below;
  }, k, day('2021-01-01'));
}

// W: the ratio of the market value to the realized value against its own average, on the spot market.
function mvrv(smooth: (v: number[]) => number[], k = 1): Run {
  const rows: [number, number][] = read('mvrv');
  const average200 = smooth(rows.map(([, v]) => v));
  const above = known(rows.map(([t, v], i): [number, number] => [t, v > average200[i]! ? 1 : 0]), 2);
  const spot = dailyCloses('BTC', bars).map(([t, c], i, all) => ({ t, o: all[i - 1]?.[1] ?? c, h: c, l: c, c, v: 1 }));
  return follow(spot, { want: (i) => above(spot[i]!.t) }, { from: day('2018-01-01'), bps: 8.5 * k });
}

// R: a ridge logit retrained every quarter, or the plain rule against extreme funding.
interface Logit {
  c: number;
  band?: number;
  below?: number;
  k?: number;
}
function features(): (number[] | undefined)[] {
  const open = interest('BTC');
  const paid = bars.map((b) => Array.from({ length: 24 }, (_, h) => funding.get(b.t + h * HOUR) ?? 0).reduce((s, x) => s + x, 0));
  const moves = bars.map((b, i) => (i === 0 ? 0 : Math.log(b.c / bars[i - 1]!.c)));
  const held = bars.map((b) => open.get(b.t + DAY - 300_000) ?? open.get(b.t + DAY - 600_000) ?? open.get(b.t + DAY - 900_000) ?? NaN);
  for (let i = 1; i < held.length; i++) if (Number.isNaN(held[i]!)) held[i] = held[i - 1]!;
  return bars.map((_, i) => {
    if (i < 30) return undefined;
    const back = (n: number) => Math.log(bars[i]!.c / bars[i - n]!.c);
    const row = [
      ...[1, 3, 7, 14, 30].map(back),
      ...[7, 30].map((n) => std(moves.slice(i - n + 1, i + 1))),
      ...[1, 7, 30].map((n) => mean(paid.slice(i - n + 1, i + 1))),
      ...[1, 7, 30].map((n) => Math.log(held[i]! / held[i - n]!)),
    ];
    return row.some(Number.isNaN) ? undefined : row;
  });
}
const rows = process.argv[2] === 'R' ? features() : [];
function logit({ c, band = 0, below = -1, k = 1 }: Logit): Run {
  let model: ((x: number[]) => number) | undefined;
  let quarter = '';
  let held = 0;
  return btc((t, i) => {
    const now = `${new Date(t).getUTCFullYear()}-${Math.floor(new Date(t).getUTCMonth() / 3)}`;
    if (now !== quarter) {
      quarter = now;
      const past = rows.slice(0, i - 1).flatMap((x, j) => (x ? [{ x, y: bars[j + 1]!.c > bars[j]!.c ? 1 : 0 }] : []));
      if (past.length >= 365) model = fitLogit(past, c);
    }
    const x = rows[i - 1];
    if (!model || !x) return undefined;
    const p = model(x);
    if (Math.abs(p - 0.5) >= band) held = p > 0.5 ? 1 : below;
    else if (band > 0) held = 0;
    return held;
  }, k, day('2021-09-01'));
}
function against(k = 1): Run {
  const week = bars.map((_, i) => (i < 7 ? NaN : Array.from({ length: 168 }, (_, h) => funding.get(bars[i]!.t - (h + 1) * HOUR) ?? 0).reduce((s, x) => s + x, 0)));
  return btc((_, i) => {
    if (i < 372) return undefined;
    const year = [...week.slice(i - 365, i)].sort((a, b) => a - b);
    if (week[i]! >= year[328]!) return -1;
    return week[i]! <= year[36]! ? 1 : 0;
  }, k, day('2021-09-01'));
}

// S: price and open interest fall together, then a long for a day.
interface Cascade {
  move: number;
  hours: number;
  hold: number;
  both?: boolean;
  blind?: boolean;
}
function cascade({ move, hours, hold, both = false, blind = false }: Cascade) {
  return (coin: string, k: number): Run => {
    const five = candles(coin, 300_000);
    const open = interest(coin);
    const span = hours * 12;
    let [until, side] = [-1, 0];
    const start = Math.max(...[...open.keys()].slice(0, 1), day('2020-09-02'));
    return follow(
      five,
      {
        stop: 0.05,
        onStop: () => (until = -1),
        want: (i) => {
          if (i < until) return side;
          side = 0;
          if (i <= span) return 0;
          const [now, then] = [five[i - 1]!, five[i - 1 - span]!];
          const change = now.c / then.c - 1;
          const left = (open.get(now.t) ?? NaN) / (open.get(then.t) ?? NaN) - 1;
          if (!blind && !(left <= -move)) return 0;
          if (change <= -move) [until, side] = [i + hold * 12, 1];
          else if (both && change >= move) [until, side] = [i + hold * 12, -1];
          return side;
        },
      },
      { from: start, bps: costOf(coin) * k, funding: fundingOf(coin) },
    );
  };
}

const ideas: Record<string, () => void> = {
  R: () => judgeIdea({
    letter: 'R', name: 'funding and open interest to predict BTC', from: '2024-01-01', main: logit({ c: 0.01 }), twice: logit({ c: 0.01, k: 2 }),
    neighbours: [['C = 1', logit({ c: 1 })], ['only beyond 52 or 48', logit({ c: 0.01, band: 0.02 })], ['only long', logit({ c: 0.01, below: 0 })], ['against extreme funding', against()]],
  }),
  S: () => {
    const three = (o: Cascade, k = 1) => average(['BTC', 'ETH', 'SOL'].map((c) => cascade(o)(c, k)));
    const main = { move: 0.05, hours: 4, hold: 24 };
    judgeIdea({
      letter: 'S', name: 'rebound after liquidations', from: '2024-01-01', main: three(main), twice: three(main, 2),
      neighbours: [['3% in an hour', three({ ...main, move: 0.03, hours: 1 })], ['72 hours', three({ ...main, hold: 72 })], ['short after rises too', three({ ...main, both: true })], ['price alone', three({ ...main, blind: true })]],
    });
  },
  T: () => judgeIdea({
    letter: 'T', name: 'ETF flows', from: '2024-01-19', main: flows(5, -1), twice: flows(5, -1, 1, 2),
    neighbours: [['only long', flows(5, 0)], ['one session', flows(1, -1)], ['the opposite', flows(5, -1, -1)]],
  }),
  U: () => judgeIdea({
    letter: 'U', name: 'stablecoin supply', from: '2024-01-01', main: stablecoins(30), twice: stablecoins(30, 0, 2),
    neighbours: [['7 days', stablecoins(7)], ['90 days', stablecoins(90)], ['long or short', stablecoins(30, -1)]],
  }),
  W: () => judgeIdea({
    letter: 'W', name: 'MVRV against its average', from: '2024-01-01', main: mvrv((v) => sma(v, 200)), twice: mvrv((v) => sma(v, 200), 2),
    neighbours: [['100 days', mvrv((v) => sma(v, 100))], ['365 days', mvrv((v) => sma(v, 365))], ['exponential, 200', mvrv((v) => ema(v, 200))]],
  }),
};
ideas[process.argv[2] ?? '']!();
