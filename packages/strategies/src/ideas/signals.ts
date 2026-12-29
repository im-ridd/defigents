import { catalogStrategy } from '../catalog/index.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import type { Bar } from '../indicators/bar.ts';
import type { BtcSwings, SwingsState } from '../market/btc-swings.ts';
import type { PositionSide } from '../strategy/events.ts';
import { IDEA_RULES, type IdeaSignal } from './config.ts';
import type { IdeaCandle, IdeaPlan } from './idea.ts';
import { RANGE_BREAK, rangeBreaks, type RangeBreak } from './range-break.ts';
import { readStrategy, stopMultiples, type StrategyReading } from './strategy-entries.ts';

/** What was around an idea when it came, for the person who decides. It never changes the idea. */
export interface IdeaFacts {
  /** The range it came out of; null for the other signals. */
  readonly range: { readonly top: number; readonly bottom: number; readonly from: number } | null;
  /** The volume of its candle over the average of the thirty before; null when there was none. */
  readonly volume: number | null;
  readonly btcSwings: SwingsState | null;
  /** How much Bitcoin moved in the day before, as a fraction; null when it is not known. */
  readonly btcDay: number | null;
}

export interface NewIdea {
  readonly plan: IdeaPlan;
  readonly facts: IdeaFacts;
  /** The range its trailing stop starts from, if it has one. */
  readonly atr: number | null;
}

/** A signal on the closed candles of one coin, oldest first: what came, and how to follow what came before. */
export interface IdeaLook {
  /** The idea of the last candle, if it gave one. */
  readonly latest: NewIdea | null;
  /** Every idea of these candles, as if none was open: for the comparison with the research. */
  readonly all: () => NewIdea[];
  readonly candlesFor: (side: PositionSide) => IdeaCandle[];
}

const VOLUME_CANDLES = 30;

function volumeOf(bars: readonly Bar[], index: number): number | null {
  const before = bars.slice(Math.max(0, index - VOLUME_CANDLES), index);
  const usual = before.reduce((sum, bar) => sum + bar.volume, 0) / before.length;
  const volume = bars[index]?.volume;
  return volume === undefined || before.length === 0 || usual <= 0 ? null : volume / usual;
}

function lookForRanges(coin: string, bars: readonly Bar[], length: number, swings: BtcSwings): IdeaLook {
  const ideaOf = ({ index, side, top, bottom, from, atr }: RangeBreak): NewIdea[] => {
    const bar = bars[index];
    if (bar === undefined) return [];
    const at = bar.time + length;
    const sign = side === 'long' ? 1 : -1;
    const plan: IdeaPlan = {
      coin,
      side,
      entry: bar.close,
      at,
      stop: bar.close * Math.exp(-sign * RANGE_BREAK.stop * atr),
      target: bar.close * Math.exp(sign * RANGE_BREAK.target * atr),
      until: at + RANGE_BREAK.patience * length,
      trailing: null,
    };
    const facts = {
      range: { top, bottom, from },
      volume: volumeOf(bars, index),
      btcSwings: swings.at(at)?.state ?? null,
      btcDay: null,
    };
    return [{ plan, facts, atr: null }];
  };
  const found = rangeBreaks(bars);
  const last = found.filter(({ index }) => index === bars.length - 1).flatMap(ideaOf);
  return {
    // Out of two ranges at once, upwards and downwards: it says nothing.
    latest: last.length === 1 ? (last[0] ?? null) : null,
    all: () => found.flatMap(ideaOf),
    candlesFor: () => bars.map((bar) => ({ bar, atr: null, leaves: false })),
  };
}

function lookAtStrategy(id: string, coin: string, bars: readonly Bar[], length: number, swings: BtcSwings): IdeaLook {
  const compiled = catalogStrategy(id);
  const { stop, trailing } = stopMultiples(compiled);
  const readings = readStrategy(compiled, bars, (time) => ({
    regimes: { market: null, btc: null },
    btcSwings: swings.at(time)?.state ?? null,
  }));
  const ideaOf = ({ bar, entry, atr }: StrategyReading, index: number): NewIdea[] => {
    if (entry === null || atr === null) return [];
    const at = bar.time + length;
    const distance = (entry === 'long' ? 1 : -1) * stop * atr;
    return [
      {
        plan: {
          coin,
          side: entry,
          entry: bar.close,
          at,
          stop: bar.close - distance,
          target: null,
          until: null,
          trailing,
        },
        facts: { range: null, volume: volumeOf(bars, index), btcSwings: swings.at(at)?.state ?? null, btcDay: null },
        atr,
      },
    ];
  };
  const last = readings.at(-1);
  return {
    latest: last === undefined ? null : (ideaOf(last, bars.length - 1)[0] ?? null),
    all: () => readings.flatMap(ideaOf),
    // Like the strategy, it leaves on its own exit and on a signal the other way.
    candlesFor: (side) =>
      readings.map(({ bar, atr, entry, exitLong, exitShort }) => ({
        bar,
        atr,
        leaves: side === 'long' ? exitLong || entry === 'short' : exitShort || entry === 'long',
      })),
  };
}

const DAY = 86_400_000;

/** The idea with what Bitcoin did in the day before it, from Bitcoin's candles of the same length. */
export function withBtcDay(idea: NewIdea, btc: readonly Bar[], length: number): NewIdea {
  const closeAt = (end: number): number | undefined => btc.findLast((bar) => bar.time + length === end)?.close;
  const [now, before] = [closeAt(idea.plan.at), closeAt(idea.plan.at - DAY)];
  const btcDay = now === undefined || before === undefined ? null : now / before - 1;
  return { ...idea, facts: { ...idea.facts, btcDay } };
}

/** Looks for a signal on a coin's closed candles. */
export function lookForIdeas(signal: IdeaSignal, coin: string, bars: readonly Bar[], swings: BtcSwings): IdeaLook {
  const { strategy, timeframe } = IDEA_RULES[signal];
  const length = timeframeMs(timeframe);
  return strategy === undefined
    ? lookForRanges(coin, bars, length, swings)
    : lookAtStrategy(strategy, coin, bars, length, swings);
}
