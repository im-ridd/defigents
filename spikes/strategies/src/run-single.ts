import type { Candle } from './candles.ts';
import { judgeIdea } from './idea.ts';
import { atr, candles, costOf, ema, follow, fundingOf, HOUR, rsi, sma, wilder, type Rules, type Run } from './market.ts';
import { average, btcPhases } from './report.ts';
import { DAY, day, type Regime } from './stats.ts';

/**
 * Second round, the ideas that trade one major at a time on prices alone: `node src/run-single.ts L|M|N|O`.
 * L reversal in minutes, M reversion in the sideways phases, N buying the lows, O day against night.
 */
const MAJORS = ['BTC', 'ETH', 'SOL'] as const;
const LIMIT = 1.5;
/** SOL starts in September 2020: before that the average is over the coins that exist. */
type Make = (coin: string, costs: (coin: string) => number) => Run;
const thirds = (make: Make, costs: (coin: string) => number, coins: readonly string[] = MAJORS): Run => average(coins.map((c) => make(c, costs)));
const taker = (k = 1) => (coin: string) => costOf(coin) * k;

// L: after one of the widest candles of the last 30 days, the opposite position for the next candle.
function reversal(share: number, hold: number): Make {
  return (coin, costs) => {
    const bars = candles(coin, 15 * 60_000);
    const moves = bars.map((b) => Math.abs(b.c / b.o - 1));
    const [day96, month] = [96, 96 * 30];
    let [limit, until, side] = [Infinity, -1, 0];
    const rules: Rules = {
      want: (i) => {
        if (i < month) return undefined;
        // The threshold is refreshed once a day.
        if (limit === Infinity || i % day96 === 0) limit = Float64Array.from(moves.slice(i - month, i)).sort()[Math.floor(month * (1 - share))]!;
        if (moves[i - 1]! >= limit) [until, side] = [i + hold, bars[i - 1]!.c > bars[i - 1]!.o ? -1 : 1];
        return i < until ? side : 0;
      },
    };
    return follow(bars, rules, { from: day('2020-02-01'), bps: costs(coin), funding: fundingOf(coin) });
  };
}

const phase = btcPhases();
const phaseAt = (t: number): Regime | undefined => phase.get(Math.floor(t / DAY) * DAY);

interface Bands {
  hours: number;
  oscillator?: boolean;
  /** The rule of Nottra, as in its code: only long, in a calm rise. */
  nottra?: boolean;
}

function adx(bars: readonly Candle[], n: number): number[] {
  const plus = bars.map((b, i) => (i === 0 ? 0 : b.h - bars[i - 1]!.h));
  const minus = bars.map((b, i) => (i === 0 ? 0 : bars[i - 1]!.l - b.l));
  const up = wilder(plus.map((x, i) => (x > minus[i]! && x > 0 ? x : 0)), n, 1);
  const down = wilder(minus.map((x, i) => (x > plus[i]! && x > 0 ? x : 0)), n, 1);
  const dx = up.map((u, i) => (Number.isNaN(u) ? 0 : (100 * Math.abs(u - down[i]!)) / (u + down[i]!)));
  return wilder(dx, n, n);
}

// M: outside the Bollinger bands towards their middle, only while the app calls the market sideways.
function bands({ hours, oscillator = true, nottra = false }: Bands): Make {
  return (coin, costs) => {
    const bars = candles(coin, hours * HOUR);
    const closes = bars.map((b) => b.c);
    const middle = sma(closes, 20);
    const squares = sma(closes.map((c) => c * c), 20);
    const width = middle.map((m, i) => 2 * Math.sqrt(Math.max(0, squares[i]! - m * m)));
    const [strength, range, trend, power] = [rsi(closes, 14), atr(bars, 14), ema(closes, 200), adx(bars, 14)];
    let [side, level] = [0, 0];
    const enter = (k: number): number => {
      if (nottra) return closes[k]! < middle[k]! - width[k]! && strength[k]! < 30 && power[k]! < 25 && closes[k]! > trend[k]! ? 1 : 0;
      if (closes[k]! < middle[k]! - width[k]! && (!oscillator || strength[k]! < 30)) return 1;
      return closes[k]! > middle[k]! + width[k]! && (!oscillator || strength[k]! > 70) ? -1 : 0;
    };
    const leave = (k: number): boolean => {
      if (nottra) return closes[k]! > middle[k]! || strength[k]! > 55;
      return side * (closes[k]! - middle[k]!) >= 0 || side * (closes[k]! - level) <= 0;
    };
    const rules: Rules = {
      want: (i) => {
        const k = i - 1;
        if (k < 250) return undefined;
        const allowed = nottra || phaseAt(bars[i]!.t) === 'range';
        if (side !== 0 && (!allowed || leave(k))) side = 0;
        else if (side === 0 && allowed) {
          side = enter(k);
          level = closes[k]! - side * 3 * range[k]!;
        }
        return side;
      },
    };
    return follow(bars, rules, { from: day('2020-03-01'), bps: costs(coin), funding: fundingOf(coin) });
  };
}

// N: the day after the lowest close of the last days.
function lows(n: number, highs = false): Make {
  return (coin, costs) => {
    const bars = candles(coin, DAY);
    const at = (i: number) => bars.slice(i - n, i).map((b) => b.c);
    const want = (i: number) => {
      if (i < n) return undefined;
      const last = bars[i - 1]!.c;
      return last <= Math.min(...at(i)) || (highs && last >= Math.max(...at(i))) ? 1 : 0;
    };
    return follow(bars, { want }, { from: day('2020-02-01'), bps: costs(coin), funding: fundingOf(coin) });
  };
}

const connors: Make = (coin, costs) => {
  const bars = candles(coin, DAY);
  const closes = bars.map((b) => b.c);
  const [fast, slow, short] = [rsi(closes, 2), sma(closes, 200), sma(closes, 5)];
  let inside = 0;
  const want = (i: number) => {
    const k = i - 1;
    if (k < 199) return undefined;
    if (inside === 0 && fast[k]! < 5 && closes[k]! > slow[k]!) inside = 1;
    else if (inside === 1 && closes[k]! > short[k]!) inside = 0;
    return inside;
  };
  return follow(bars, { want }, { from: day('2020-02-01'), bps: costs(coin), funding: fundingOf(coin) });
};

// O: twelve hours each; "against" takes the side opposite to the same session of the day before.
function sessions(start: number, night: 'long' | 'against'): Make {
  return (coin, costs) => {
    const bars = candles(coin, HOUR);
    const first = bars[0]!.t;
    const at = (t: number) => bars[(t - first) / HOUR];
    const want = (i: number) => {
      const t = bars[i]!.t;
      const hour = (t / HOUR) % 24;
      const isDay = hour === start;
      if (!isDay && hour !== (start + 12) % 24) return undefined;
      if (!isDay && night === 'long') return 1;
      const [from, to] = [at(t - DAY), at(t - 12 * HOUR)];
      if (!from || !to) return 0;
      return to.o > from.o ? -1 : 1;
    };
    return follow(bars, { want }, { from: day('2020-02-01'), bps: costs(coin), funding: fundingOf(coin) });
  };
}

const ideas: Record<string, () => void> = {
  L: () => {
    const main = reversal(0.1, 1);
    judgeIdea({
      letter: 'L', name: 'reversal in 15 minutes', from: '2024-01-01', main: thirds(main, taker()), twice: thirds(main, taker(2)),
      neighbours: [
        ['four candles', thirds(reversal(0.1, 4), taker())],
        ['the widest 1%', thirds(reversal(0.01, 1), taker())],
        ['limit orders, always filled', thirds(main, () => LIMIT)],
      ],
    });
  },
  M: () => {
    const main = bands({ hours: 4 });
    judgeIdea({
      letter: 'M', name: 'reversion in the sideways phases', from: '2024-01-01', main: thirds(main, taker()), twice: thirds(main, taker(2)),
      neighbours: [
        ['1 hour', thirds(bands({ hours: 1 }), taker())],
        ['without RSI', thirds(bands({ hours: 4, oscillator: false }), taker())],
        ['Nottra, 1 hour', thirds(bands({ hours: 1, nottra: true }), taker())],
        ['Nottra, 4 hours', thirds(bands({ hours: 4, nottra: true }), taker())],
      ],
    });
  },
  N: () => {
    const btc = (make: Make, k = 1) => make('BTC', taker(k));
    judgeIdea({
      letter: 'N', name: 'buying the lows', from: '2022-02-04', main: btc(lows(10)), twice: btc(lows(10), 2),
      neighbours: [
        ['20 days', btc(lows(20))],
        ['BTC, ETH, SOL', thirds(lows(10), taker())],
        ['lows and highs', btc(lows(10, true))],
        ['RSI(2), three coins', thirds(connors, taker())],
      ],
    });
  },
  O: () => {
    const both = (costs: (coin: string) => number): Run => average([sessions(8, 'against')('BTC', costs), sessions(5, 'long')('ETH', costs)]);
    judgeIdea({
      letter: 'O', name: 'day against night', from: '2026-01-01', main: both(taker()), twice: both(taker(2)),
      neighbours: [
        ['ETH alone', sessions(5, 'long')('ETH', taker())],
        ['limit orders, always filled', both(() => LIMIT)],
      ],
    });
  },
};
ideas[process.argv[2] ?? '']!();
