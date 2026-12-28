import { readFileSync } from 'node:fs';
import { gate, load, Rules, type Bars, type Signals } from './r18.ts';

/** Research 19: ways to enter and to manage a position, on the one-hour signals of today's bots, followed inside the hour. */
export interface Short {
  /** First short candle of every hour, plus the end. */
  from: Int32Array;
  /** Minutes of a short candle. */
  size: number;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
}
export interface Method {
  /** Stop, in ATR of one hour, when the position opens. */
  stop?: number;
  /** Two steps: the part opened at the signal, and how far (ATR) the price must go for the rest. */
  steps?: { first: number; far: number };
  /** Fine entry: a short candle closing beyond the last `minutes`, after a pullback, within `hours`; `tight` puts the stop behind the pullback. */
  fine?: { minutes: number; hours: number; tight: boolean };
  /** Part closed at `target` times the risk; `lift` then moves the stop to the entry. */
  partial?: { part: number; target: number; lift: boolean };
  /** From a gain of `after` times the risk the trailing is `width` ATR wide. */
  trailing?: { after: number; width: number };
  /** From this gain, in times the risk, the stop is at the entry. */
  even?: number;
  /** Research 21: everything closed at this many times the risk; `only` leaves no other way out but the stop. */
  goal?: { times: number; only: boolean };
  /** Research 21: enter only if the next turning point ahead is at least this many times the risk away. */
  room?: number;
}
export interface Outcome {
  gross: Float64Array;
  cost: Float64Array;
  paid: Float64Array;
  trades: { day: number; net: number; hours: number }[];
}
export const BOTS = [
  { name: 'breakout', family: 'breakout', p: [72, 1 / 3] },
  { name: 'levels', family: 'levels', p: [20, 48] },
] as const;
export const FIRST_DAY = Math.floor(Date.UTC(2010, 0, 1) / 86_400_000);
export const DAYS = Math.floor(Date.UTC(2027, 0, 1) / 86_400_000) - FIRST_DAY;
const [TRAIL, WAIT, MAKER] = [6, 12, 1.5e-4];

export interface Ready { b: Bars; short: Short; open: Uint8Array; signals: Signals[]; ahead: { up: Float64Array; down: Float64Array } }
/** Room to the nearest of the last turning points above and below each close, known only `strength` candles later; endless when there is none. */
function room(b: Bars, strength = 40, keep = 24): { up: Float64Array; down: Float64Array } {
  const [up, down] = [new Float64Array(b.n).fill(Infinity), new Float64Array(b.n).fill(Infinity)];
  const [tops, lows]: [number[], number[]] = [[], []];
  for (let i = 0; i < b.n; i++) {
    const at = i - strength;
    if (at >= strength) {
      let [isTop, isLow] = [true, true];
      for (let k = at - strength; k <= i && (isTop || isLow); k++) {
        if (b.h[k]! > b.h[at]!) isTop = false;
        if (b.l[k]! < b.l[at]!) isLow = false;
      }
      if (isTop && tops.push(b.h[at]!) > keep) tops.shift();
      if (isLow && lows.push(b.l[at]!) > keep) lows.shift();
    }
    for (const x of tops) if (x > b.c[i]!) up[i] = Math.min(up[i]!, x - b.c[i]!);
    for (const x of lows) if (x < b.c[i]!) down[i] = Math.min(down[i]!, b.c[i]! - x);
  }
  return { up, down };
}
export function ready(tag: string, limit = 1): Ready {
  const b = load(tag, '1h');
  const raw = new Float64Array(new Uint8Array(readFileSync(new URL(`../output/r18/bars/${tag}-fast.f64`, import.meta.url))).buffer);
  const n = raw.length / 5;
  const column = (k: number) => Float64Array.from({ length: n }, (_, i) => raw[i * 5 + k]!);
  const from = new Int32Array(b.n + 1).fill(n);
  for (let i = n - 1; i >= 0; i--) from[raw[i * 5]!] = i;
  const rules = new Rules(b);
  return { b, ahead: room(b), open: gate(b, limit), signals: BOTS.map((bot) => rules.signals(bot.family, bot.p)), short: { from, size: tag.startsWith('coin') ? 15 : 5, o: column(1), h: column(2), l: column(3), c: column(4) } };
}

interface Pending { side: number; signal: number; atr: number; until: number; best: number; back: number; armed: boolean; enter: boolean }

export function run({ b, short: s, open, signals, ahead }: Ready, bot: number, m: Method): Outcome {
  const { long, short, leaveLong, leaveShort } = signals[bot]!;
  const out: Outcome = { gross: new Float64Array(DAYS), cost: new Float64Array(DAYS), paid: new Float64Array(DAYS), trades: [] };
  const maker = Math.min(MAKER, b.cost);
  const wide = m.stop ?? 2;
  let [side, units, mark, level, best, entry, risk, opened, sofar] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let [want, leave, addAt, addUntil, target] = [0, false, 0, 0, 0];
  let wait: Pending | undefined;
  let today = 0;
  const pay = (value: number, rate: number) => {
    out.cost[today]! += 100 * value * rate;
    sofar -= value * rate;
  };
  /** Books what the open units have made since the last look. */
  const look = (price: number) => {
    const made = side * units * (price - mark);
    out.gross[today]! += 100 * made;
    sofar += made;
    mark = price;
  };
  const enter = (way: number, price: number, base: number, distance: number, part: number, j: number, rate: number) => {
    [side, mark, entry, risk, opened, best, sofar] = [way, price, price, distance, j, 0, 0];
    units = (part * Math.min(3, (0.01 * base) / distance)) / base;
    level = base - way * distance;
    const times = m.goal?.times ?? m.partial?.target;
    target = times === undefined ? 0 : price + way * times * distance;
    pay(units * price, b.cost * rate);
  };
  const leaveAt = (price: number, j: number, rate: number) => {
    look(price);
    pay(units * price, b.cost * rate);
    out.trades.push({ day: b.day[opened]!, net: 100 * sofar, hours: j - opened });
    [side, addAt, target] = [0, 0, 0];
  };
  const better = (a: number, z: number) => (side > 0 ? Math.max(a, z) : Math.min(a, z));
  const beyond = (price: number, line: number, way: number) => way * (price - line) >= 0;

  /** The stop for the hour that starts, from what was known at the last close. */
  const trail = (atr: number) => {
    if (best === 0 || m.goal?.only) return;
    const gain = (side * (best - entry)) / risk;
    const width = m.trailing && gain >= m.trailing.after ? m.trailing.width : TRAIL;
    level = better(level, best - side * width * atr);
    if (m.even !== undefined && gain >= m.even) level = better(level, entry);
  };
  /** An open position inside one short candle: the stop first, then the target, then the second step. */
  const hold = (k: number, j: number, atr: number) => {
    const [top, low] = side > 0 ? [s.h[k]!, s.l[k]!] : [s.l[k]!, s.h[k]!];
    if (beyond(level, low, side)) return leaveAt(side > 0 ? Math.min(s.o[k]!, level) : Math.max(s.o[k]!, level), j, 1.5);
    if (target !== 0 && beyond(top, target * (1 + side * 1e-4), side)) {
      if (m.goal) return leaveAt(target, j, maker / b.cost);
      look(target);
      pay(m.partial!.part * units * target, maker);
      units *= 1 - m.partial!.part;
      if (m.partial!.lift) level = better(level, entry);
      target = 0;
    }
    if (addAt !== 0 && j < addUntil && beyond(top, addAt, side)) {
      const price = better(s.o[k]!, addAt);
      look(price);
      level = better(level, price - side * wide * atr);
      const more = Math.min(3 / price - units, ((1 - m.steps!.first) * 0.01) / Math.max(1e-9, side * (price - level)));
      if (more > 0) {
        units += more;
        pay(more * price, b.cost * 1.5);
      }
      addAt = 0;
      if (beyond(level, low, side)) return leaveAt(level, j, 1.5);
    }
    best = best === 0 ? top : better(best, top);
  };
  /** An entry still waiting inside one short candle. */
  const seek = (w: Pending, k: number, j: number) => {
    const [top, low] = w.side > 0 ? [s.h[k]!, s.l[k]!] : [s.l[k]!, s.h[k]!];
    if (m.steps) {
      const line = w.signal + w.side * m.steps.far * w.atr;
      if (!beyond(top, line, w.side)) return;
      const price = w.side > 0 ? Math.max(s.o[k]!, line) : Math.min(s.o[k]!, line);
      enter(w.side, price, price, wide * w.atr, 1, j, 1.5);
      wait = undefined;
      if (beyond(level, low, side)) leaveAt(level, j, 1.5);
      else best = top;
      return;
    }
    if (w.enter) {
      const price = s.o[k]!;
      const behind = (w.side * (price - w.back)) / w.atr + 0.1;
      enter(w.side, price, price, (m.fine!.tight ? Math.min(2, Math.max(0.5, behind)) : wide) * w.atr, 1, j, 1);
      wait = undefined;
      return hold(k, j, w.atr);
    }
    // A new best starts a new pullback; the pullback is measured from it.
    if (w.side * (top - w.best) > 0) [w.best, w.back, w.armed] = [top, s.c[k]!, false];
    else if (w.side * (low - w.back) < 0) w.back = low;
    if (w.side * (w.best - w.back) >= 0.25 * w.atr) w.armed = true;
    if (!w.armed) return;
    const count = m.fine!.minutes / s.size;
    let line = w.side > 0 ? -Infinity : Infinity;
    for (let q = Math.max(0, k - count); q < k; q++) line = w.side > 0 ? Math.max(line, s.h[q]!) : Math.min(line, s.l[q]!);
    if (w.side * (s.c[k]! - line) > 0) w.enter = true;
  };

  for (let j = 1; j < b.n; j++) {
    const i = j - 1;
    if (side === 0 && want === 0 && !wait) {
      if (open[j] === 1 && b.atr[j]! > 0) want = decide(j);
      continue;
    }
    today = b.day[j]! - FIRST_DAY;
    if (side !== 0 && (leave || b.live[i] === 0)) leaveAt(b.o[j]!, j, 1);
    if (wait && (j >= wait.until || b.live[i] === 0 || (wait.side > 0 ? leaveLong[i] : leaveShort[i]) === 1)) wait = undefined;
    if (want !== 0 && side === 0) {
      const atr = b.atr[i]!;
      const later = m.fine !== undefined || m.steps?.first === 0;
      if (!later) {
        enter(want, b.o[j]!, b.c[i]!, wide * atr, m.steps?.first ?? 1, j, 1);
        if (m.steps) [addAt, addUntil] = [entry + want * m.steps.far * atr, j + WAIT];
        wait = undefined;
      } else if (wait?.side !== want) wait = { side: want, signal: b.c[i]!, atr, until: j + (m.fine?.hours ?? WAIT), best: b.c[i]!, back: b.c[i]!, armed: false, enter: false };
    }
    if (side !== 0) trail(b.atr[i]!);
    for (let k = s.from[j]!; k < s.from[j + 1]!; k++) {
      if (side !== 0) hold(k, j, b.atr[i]!);
      else if (wait) seek(wait, k, j);
    }
    if (side !== 0) {
      look(b.c[j]!);
      const rate = side > 0 ? b.paidLong[j + 1]! - b.paidLong[j]! : b.paidShort[j + 1]! - b.paidShort[j]!;
      out.paid[today]! += 100 * units * b.c[j]! * rate;
      sofar -= units * b.c[j]! * rate;
    }
    const [up, down] = [long[j] === 1 && b.way[j]! > 0, short[j] === 1 && b.way[j]! < 0];
    leave = !m.goal?.only && ((side > 0 && (leaveLong[j] === 1 || down)) || (side < 0 && (leaveShort[j] === 1 || up)));
    want = open[j] === 1 && b.atr[j]! > 0 ? decide(j) : 0;
  }
  return out;

  function decide(j: number): number {
    const up = long[j] === 1 && b.way[j]! > 0;
    const down = short[j] === 1 && b.way[j]! < 0;
    const way = up && side <= 0 ? 1 : down && side >= 0 ? -1 : 0;
    if (way !== 0 && m.room !== undefined && (way > 0 ? ahead.up[j]! : ahead.down[j]!) < m.room * wide * b.atr[j]!) return 0;
    return way;
  }
}
