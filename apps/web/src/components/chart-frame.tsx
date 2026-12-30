'use client';

import { useCallback, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatDay, formatMoment, formatMonth, formatTime, formatUsd, type MoneyStyle } from '@/lib/format.ts';
import { color } from '@/lib/theme.ts';

/** Shared by the line and candle charts: sizes, axis labels, width tracking and pointer handling. */
export const SURFACE = color('panel');
export const GRID = color('line');
export const CROSSHAIR = color('mute');
export const PAD = { top: 12, bottom: 24 };
/** Phones get a shorter chart; it stays the width of the card. */
const TALL = 260;
const SHORT = 200;
/** The chart a page is about, on computers and on phones. */
const PAGE_TALL = 400;
const PAGE_SHORT = 260;
const NARROW = 520;
/** Room for the levels to the right of a line, where it does not cover them; on phones they stay inside. */
export const LEVELS_GUTTER = 56;
/** Labels keep this distance from the card's edges. */
export const EDGE = 12;

/** Over this span the axis shows months instead of days; under the short one, hours. */
const LONG_SPAN_MS = 400 * 86_400_000;
const SHORT_SPAN_MS = 2 * 86_400_000;

export function chartHeight(width: number, tall = false): { height: number; narrow: boolean } {
  const narrow = width < NARROW;
  const [short, full] = tall ? [PAGE_SHORT, PAGE_TALL] : [SHORT, TALL];
  return { height: narrow ? short : full, narrow };
}

/** Axis label of a time: hours for a day, days, or months for more than a year. */
export function axisFormatter(first: string, last: string): (iso: string) => string {
  const span = Date.parse(last) - Date.parse(first);
  if (span > LONG_SPAN_MS) return formatMonth;
  return span <= SHORT_SPAN_MS ? formatTime : (iso) => formatDay(iso);
}

/** Width of the container, followed with a ResizeObserver (callback ref: it mounts late). */
/**
 * The chart's width, measured from its container: 0 until measured. A chart drawn at a guessed
 * width would be wider than a phone's screen on its first frame, and the browser would zoom the
 * whole page out to fit it (the coin page opened "expanded").
 */
export function useWidth(): [(element: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

/** Where a chart goes while its width is measured: as wide as the card, the chart's height. */
export const MEASURING = 'h-[200px] w-full sm:h-[260px]';
export const MEASURING_TALL = 'h-[260px] w-full sm:h-[400px]';

/** Evenly spread axis marks; a mark that would repeat the previous label (few points in a long range) is dropped. */
export function xTickIndexes(count: number, narrow: boolean, label: (index: number) => string): number[] {
  if (count <= 1) return [0];
  const marks = Math.min(narrow ? 3 : 4, count);
  const indexes = Array.from({ length: marks }, (_, i) => Math.round((i * (count - 1)) / (marks - 1)));
  return indexes.filter((index, i) => i === 0 || label(index) !== label(indexes[i - 1] ?? 0));
}

export function anchorFor(index: number, lastIndex: number): 'start' | 'middle' | 'end' {
  if (index === 0) return 'start';
  return index === lastIndex ? 'end' : 'middle';
}

/** Distinct compact labels for the levels ("$1.8K"), full ones when compact would repeat. */
const DAY_MS = 86_400_000;

/**
 * How the pointer's moment is written: day and year, plus the time when the points are less than
 * a day apart (a daily point's time would only be midnight).
 */
export function momentFormatter(times: readonly string[]): (iso: string) => string {
  const [first, second] = times;
  const step = first !== undefined && second !== undefined ? Date.parse(second) - Date.parse(first) : DAY_MS;
  return (iso) => formatMoment(iso, step < DAY_MS);
}

export function levelLabels(
  levels: number[],
  format: (value: number, style: MoneyStyle) => string = (v, style) => formatUsd(String(v), style === 'compact'),
): string[] {
  const compact = levels.map((v) => format(v, 'compact'));
  return new Set(compact).size === compact.length ? compact : levels.map((v) => format(v, 'full'));
}

/** Vertical scale with a little room above and below; three levels: highest, middle, lowest. */
export function valueScale(
  min: number,
  max: number,
  height: number,
): { y: (value: number) => number; levels: number[] } {
  const span = max - min || Math.abs(max) || 1;
  const low = min - span * 0.08;
  const high = max + span * 0.12;
  const plot = height - PAD.top - PAD.bottom;
  return {
    y: (value) => PAD.top + (1 - (value - low) / (high - low)) * plot,
    levels: [max, (max + min) / 2, min],
  };
}

/**
 * The point under the pointer or picked with the arrow keys (Escape leaves): `pick` and `keys` go
 * on the SVG, `index` (null when nothing is picked) drives the crosshair and the header.
 */
export function usePointer(
  count: number,
  onIndex?: (index: number | null) => void,
  /** Candles: each point owns an equal band of the width (lines: points sit on the edges). */
  bands = false,
  /** Pixels on the right without points: the levels are written there. */
  gutter = 0,
): {
  index: number | null;
  set: (index: number | null) => void;
  pick: (event: PointerEvent<SVGSVGElement>) => void;
  keys: (event: KeyboardEvent<SVGSVGElement>) => void;
} {
  const [index, setIndex] = useState<number | null>(null);
  const last = count - 1;
  const set = (next: number | null): void => {
    setIndex(next);
    onIndex?.(next);
  };
  const pick = (event: PointerEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / (box.width - gutter);
    const at = bands ? Math.floor(ratio * count) : Math.round(ratio * last);
    set(Math.min(last, Math.max(0, at)));
  };
  const keys = (event: KeyboardEvent<SVGSVGElement>): void => {
    if (event.key === 'ArrowLeft') set(Math.max(0, (index ?? last) - 1));
    else if (event.key === 'ArrowRight') set(Math.min(last, (index ?? last - 1) + 1));
    else if (event.key === 'Escape') set(null);
    else return;
    event.preventDefault();
  };
  return { index, set, pick, keys };
}
