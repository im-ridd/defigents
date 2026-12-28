import type { EyeTestChart } from '@defigents/api-contract';

/** Where things are on the chart of the Eye test: which candles are in view, and what each point means. */

/** Room for the prices on the right and the times below. */
export const AXIS = 52;
export const FOOT = 20;
const RSI_SHARE = 0.22;
/** Candles of the past that stay in view when what came next is shown. */
const PAST_KEPT = 60;
const FEWEST = 20;

/** How many candles are in view, and the index just past the last one. */
export interface View {
  readonly shown: number;
  readonly end: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);

/** As many candles as can be told apart on this width. */
export const candlesFor = (width: number): number => clamp(Math.round((width - AXIS) / 5), 50, 120);

/** The newest candles, near the right edge; all that came after the decision, if there is any. */
export function latest(data: EyeTestChart, shown: number): View {
  const count = data.minutes.length;
  const future = data.minutes.filter((x) => x >= 0).length;
  const fitting = Math.min(future === 0 ? shown : Math.max(shown, future + PAST_KEPT), count + 10);
  return { shown: fitting, end: count + Math.ceil(fitting * 0.06) };
}

/** Moves the view by some candles, never past the first nor far beyond the last. */
export function panned({ shown, end }: View, candles: number, count: number): View {
  return { shown, end: clamp(end + candles, Math.min(shown, count), count + Math.floor(shown / 2)) };
}

/** Shows `shown` candles; what is at `anchor` (0 the left edge, 1 the right one) stays where it is. */
export function zoomed(view: View, shown: number, anchor: number, count: number): View {
  const next = clamp(Math.round(shown), FEWEST, count + 10);
  const end = view.end + Math.round((next - view.shown) * (1 - anchor));
  return panned({ shown: next, end }, 0, count);
}

export class Geometry {
  readonly width: number;
  readonly height: number;
  readonly plotWidth: number;
  readonly priceHeight: number;
  /** Width of a candle with its gap. */
  readonly step: number;
  /** The candles in view: `to` is excluded. */
  readonly from: number;
  readonly to: number;
  readonly low: number;
  readonly high: number;
  readonly #first: number;

  /** `held` are prices that must be in view too: the order being prepared. */
  constructor(data: EyeTestChart, { shown, end }: View, { width, height }: Size, held: readonly number[]) {
    this.width = width;
    this.height = height;
    this.plotWidth = Math.max(width - AXIS, 1);
    this.priceHeight = Math.max((height - FOOT) * (1 - RSI_SHARE), 1);
    this.step = this.plotWidth / shown;
    this.#first = end - shown;
    this.from = Math.max(end - shown, 0);
    this.to = Math.min(end, data.minutes.length);
    const high = Math.max(...data.high.slice(this.from, this.to), ...held);
    const low = Math.min(...data.low.slice(this.from, this.to), ...held);
    const room = (high - low) * 0.06 || high * 0.01;
    this.high = high + room;
    this.low = low - room;
  }

  x(index: number): number {
    return (index - this.#first + 0.5) * this.step;
  }

  y(price: number): number {
    return this.priceHeight * (1 - (price - this.low) / (this.high - this.low));
  }

  /** The price at a height, kept inside the pane. */
  priceAt(y: number): number {
    return this.low + (1 - clamp(y, 0, this.priceHeight) / this.priceHeight) * (this.high - this.low);
  }

  /** How much price a distance on the screen is. */
  priceSpan(pixels: number): number {
    return (pixels / this.priceHeight) * (this.high - this.low);
  }

  indexAt(x: number): number {
    return Math.floor(x / this.step + this.#first);
  }
}
