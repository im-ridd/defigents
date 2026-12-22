import { z } from 'zod';
import type { Bar } from './bar.ts';
import type { IndicatorDefinition } from './indicator.ts';
import { pushWindow } from './math.ts';

const swingLevelsParams = z.strictObject({
  /** Bars on each side of a turning point that must not go past it: the higher, the fewer and stronger the levels. */
  strength: z.number().int().min(2).max(100).default(20),
  /** How many of the latest turning points of each kind stay levels. */
  keep: z.number().int().min(1).max(50).default(12),
});
type SwingLevelsParams = z.infer<typeof swingLevelsParams>;

interface SwingLevelsState {
  readonly seen: number;
  readonly close: number | null;
  /** Highs and lows of the last 2 × strength + 1 bars. */
  readonly highs: readonly number[];
  readonly lows: readonly number[];
  /** The latest confirmed turning points, oldest first. */
  readonly swingHighs: readonly number[];
  readonly swingLows: readonly number[];
}

const span = (p: SwingLevelsParams): number => 2 * p.strength + 1;
const warmup = (p: SwingLevelsParams): number => span(p) * p.keep + 1;

/** The middle of a full window when nothing in it goes past it: a turning point, known `strength` bars later. */
function turningPoint(window: readonly number[], size: number, extreme: number): number | null {
  const middle = window[(size - 1) / 2];
  return window.length === size && middle === extreme ? middle : null;
}

function withLevel(levels: readonly number[], level: number | null, keep: number): readonly number[] {
  return level === null ? levels : pushWindow(levels, level, keep);
}

/** The nearest levels around the last close; past every known one, the extreme of the recent bars. */
function levelsOf(state: SwingLevelsState, close: number): { support: number; resistance: number } {
  const above = state.swingHighs.filter((level) => level > close);
  const below = state.swingLows.filter((level) => level < close);
  return {
    support: below.length > 0 ? Math.max(...below) : Math.min(...state.lows),
    resistance: above.length > 0 ? Math.min(...above) : Math.max(...state.highs),
  };
}

function next(p: SwingLevelsParams, s: SwingLevelsState, bar: Bar): SwingLevelsState {
  const size = span(p);
  const highs = pushWindow(s.highs, bar.high, size);
  const lows = pushWindow(s.lows, bar.low, size);
  return {
    seen: Math.min(s.seen + 1, warmup(p)),
    close: bar.close,
    highs,
    lows,
    swingHighs: withLevel(s.swingHighs, turningPoint(highs, size, Math.max(...highs)), p.keep),
    swingLows: withLevel(s.swingLows, turningPoint(lows, size, Math.min(...lows)), p.keep),
  };
}

/**
 * Support and resistance as a trader draws them: the market's own turning points (a high or a low
 * that the bars around it did not pass), the nearest one below and above the price. They are those
 * of the bars before this one, so a close can be beyond them (a break).
 */
export const swingLevels: IndicatorDefinition<SwingLevelsParams, SwingLevelsState, 'support' | 'resistance'> = {
  type: 'swing-levels',
  params: swingLevelsParams,
  outputs: ['support', 'resistance'],
  warmup,
  init: () => ({ seen: 0, close: null, highs: [], lows: [], swingHighs: [], swingLows: [] }),
  update: (p, s, bar) => {
    const ready = s.close !== null && s.seen + 1 >= warmup(p);
    return { state: next(p, s, bar), value: ready ? levelsOf(s, s.close) : null };
  },
};
