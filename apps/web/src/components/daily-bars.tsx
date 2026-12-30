'use client';

import { useState, type JSX, type PointerEvent } from 'react';
import { levelLabels, useWidth } from '@/components/chart-frame.tsx';
import { cn } from '@/components/ui.tsx';
import { barLevel, textWidth } from '@/lib/chart-labels.ts';
import { formatDate, formatDay, formatMonth } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

/**
 * A value per day (or per month on long periods), such as the income in Earn or the fees paid: one
 * series of thin bars, so no legend (the card title names it). One hue,
 * two levels with their figure, tooltip with the exact value under the pointer or the finger (sliding along
 * the bars moves it, as on the value chart), and a table for screen readers.
 */
export interface BarPoint {
  /** `YYYY-MM-DD` or `YYYY-MM`. */
  label: string;
  valueUsd: string;
}

/** Few bars stay thin instead of filling the width. */
const BAR_REM = 3.5;
const REM = 16;
/** Room on top for the highest level's figure. */
const TOP = '1.25rem';
/** Over this many days the bars are months. */
const MAX_DAILY_BARS = 120;
/** From here the space between two bars is a hair. */
const MANY_BARS = 45;

/** Days as they are, or summed per month when there are too many to read. */
export function toBars(days: readonly { day: string; valueUsd: string }[], from: string, to: Date): BarPoint[] {
  const span = (to.getTime() - Date.parse(from)) / 86_400_000;
  if (span <= MAX_DAILY_BARS) return days.map((d) => ({ label: d.day, valueUsd: d.valueUsd }));
  const months = new Map<string, number>();
  for (const d of days) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) ?? 0) + Number(d.valueUsd));
  // Display only: the exact per-day values stay in the API answer.
  return [...months].map(([label, value]) => ({ label, valueUsd: value.toFixed(2) }));
}

/** Days are UTC: read at noon, they keep their date in most time zones. */
const momentOf = (label: string): string => (label.length === 7 ? `${label}-01T12:00:00Z` : `${label}T12:00:00Z`);

function describe(label: string): string {
  return label.length === 7 ? formatMonth(momentOf(label)) : formatDate(momentOf(label));
}

const axisLabel = (label: string): string =>
  label.length === 7 ? formatMonth(momentOf(label)) : formatDay(momentOf(label));

/** The bars drawn where a figure this wide goes, at the right end, as shares of the highest one. */
function barsBehind(points: readonly BarPoint[], max: number, width: number, figure: number): number[] {
  const bar = Math.min(width, points.length * BAR_REM * REM) / points.length;
  return points.filter((_, i) => (i + 1) * bar > width - figure).map((p) => Number(p.valueUsd) / max);
}

/** The highest bar and about half of it, as thin lines; their figures are over the lines at the right end, where no bar is. */
function Levels({
  points,
  max,
  width,
}: Readonly<{ points: readonly BarPoint[]; max: number; width: number }>): JSX.Element {
  const money = useMoney();
  const write = (levels: number[]): string[] =>
    levelLabels(levels, (value, style) => money.format(String(value), style));
  const figure = Math.max(...write([max, max / 2]).map(textWidth));
  const second = barLevel(barsBehind(points, max, width, figure));
  const shares = second === undefined ? [1] : [1, second];
  const labels = write(shares.map((share) => max * share));
  return (
    <>
      {shares.map((share, index) => (
        <div
          key={share}
          aria-hidden
          className="absolute inset-x-0 border-t border-line text-right text-tiny tabular-nums text-sub"
          style={{ top: `calc(${TOP} + (100% - ${TOP}) * ${String(1 - share)})` }}
        >
          <span className="absolute right-0 bottom-0.5">{labels[index]}</span>
        </div>
      ))}
    </>
  );
}

/** Under the bars: the first, the middle and the last date. */
function Dates({ points }: Readonly<{ points: readonly BarPoint[] }>): JSX.Element {
  const last = points.length - 1;
  const marks = [...new Set([0, Math.round(last / 2), last])];
  return (
    <div className="mt-1.5 flex justify-between text-tiny text-mute">
      {marks.map((index) => (
        <span key={index}>{axisLabel(points[index]?.label ?? '')}</span>
      ))}
    </div>
  );
}

/** The bar pointed at: its figure and its date, over it and never past the edges. */
function Pointed({ point, at }: Readonly<{ point: BarPoint; at: number }>): JSX.Element {
  const money = useMoney();
  const share = `${String(at * 100)}%`;
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 rounded-md border border-line bg-page px-2 py-1 text-xs whitespace-nowrap"
      style={{ left: share, transform: `translateX(-${share})` }}
    >
      <div className="font-semibold text-ink">{money.format(point.valueUsd)}</div>
      <div className="text-sub">{describe(point.label)}</div>
    </div>
  );
}

export function DailyBars({
  points,
  what = 'Earned',
  empty = 'No income in this period.',
}: Readonly<{
  points: BarPoint[];
  /** What the bars measure, for screen readers: "Earned" reads "Earned per day". */
  what?: string;
  empty?: string;
}>): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  const [ref, measured] = useWidth();
  // In the currency chosen on the total, at today's rate.
  const money = useMoney();
  if (points.length === 0) return <p className="text-sm text-mute">{empty}</p>;
  const max = Math.max(...points.map((p) => Number(p.valueUsd)), 0.01);
  const shown = active === null ? undefined : points[active];
  // The bar under the pointer, from its position across the chart: a finger sliding while pressed
  // stays captured by the chart, so the bars themselves would never hear it.
  const pick = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.floor(((event.clientX - box.left) / box.width) * points.length);
    setActive(Math.min(points.length - 1, Math.max(0, at)));
  };
  const width = { maxWidth: `${String(points.length * BAR_REM)}rem` };
  return (
    <div>
      <div ref={ref} className="relative h-44 border-b border-line sm:h-52">
        {measured === 0 ? null : <Levels points={points} max={max} width={measured} />}
        <div className="relative h-full">
          <div
            role="img"
            aria-label={`${what} per ${points[0]?.label.length === 7 ? 'month' : 'day'}`}
            className={cn(
              'flex h-full touch-pan-y items-end',
              points.length > MANY_BARS ? 'gap-px' : 'gap-0.5 sm:gap-1',
            )}
            style={{ ...width, paddingTop: TOP }}
            onPointerDown={pick}
            onPointerMove={pick}
            // A finger lifted keeps its day in view; a mouse leaving clears it.
            onPointerLeave={(event) => {
              if (event.pointerType === 'mouse') setActive(null);
            }}
          >
            {points.map((p, i) => (
              <div
                key={p.label}
                className={cn('min-h-px min-w-0 flex-1 rounded-t-sm bg-accent', active === i ? '' : 'opacity-80')}
                style={{ height: `${String((Number(p.valueUsd) / max) * 100)}%` }}
              />
            ))}
          </div>
          {shown && active !== null ? <Pointed point={shown} at={active / Math.max(1, points.length - 1)} /> : null}
        </div>
      </div>
      <div style={width}>
        <Dates points={points} />
      </div>
      {/* For screen readers: every bar's exact value. In a div: a table ignores the 1px width of
          `sr-only` and would widen the page on phones. */}
      <div className="sr-only">
        <table>
          <tbody>
            {points.map((p) => (
              <tr key={p.label}>
                <td>{describe(p.label)}</td>
                <td>{money.format(p.valueUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
