'use client';

import { useState, type JSX, type PointerEvent } from 'react';
import { formatDate, formatMonth } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { color } from '@/lib/theme.ts';

/**
 * A value per day (or per month on long periods), such as the income in Earn or the fees paid: one
 * series of thin bars, so no legend (the card title names it). Same rules as the value chart: one validated hue on the dark surface,
 * hairline baseline, tooltip with the exact value under the pointer or the finger (sliding along
 * the bars moves it, as on the value chart), and a table for screen readers.
 */
export interface BarPoint {
  /** `YYYY-MM-DD` or `YYYY-MM`. */
  label: string;
  valueUsd: string;
}

const HEIGHT = 160;
const SERIES = color('accent');
const GRID = color('line');
/** Over this many days the bars are months. */
const MAX_DAILY_BARS = 120;

/** Days as they are, or summed per month when there are too many to read. */
export function toBars(days: readonly { day: string; valueUsd: string }[], from: string, to: Date): BarPoint[] {
  const span = (to.getTime() - Date.parse(from)) / 86_400_000;
  if (span <= MAX_DAILY_BARS) return days.map((d) => ({ label: d.day, valueUsd: d.valueUsd }));
  const months = new Map<string, number>();
  for (const d of days) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) ?? 0) + Number(d.valueUsd));
  // Display only: the exact per-day values stay in the API answer.
  return [...months].map(([label, value]) => ({ label, valueUsd: value.toFixed(2) }));
}

function describe(label: string): string {
  return label.length === 7 ? formatMonth(`${label}-01T00:00:00Z`) : formatDate(`${label}T00:00:00Z`);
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
  // In the currency chosen on the total, at today's rate.
  const money = useMoney();
  if (points.length === 0) return <p className="text-sm text-mute">{empty}</p>;
  const max = Math.max(...points.map((p) => Number(p.valueUsd)), 0.01);
  const shown = active === null ? undefined : points[active];
  // The bar under the pointer, from its position across the chart: a finger sliding while pressed
  // stays captured by the chart, so the bars themselves would never hear it.
  const pick = (event: PointerEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.floor(((event.clientX - box.left) / box.width) * points.length);
    setActive(Math.min(points.length - 1, Math.max(0, at)));
  };
  return (
    <div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${String(points.length * 10)} ${String(HEIGHT)}`}
          preserveAspectRatio="none"
          className="h-40 w-full touch-pan-y"
          role="img"
          aria-label={`${what} per ${points[0]?.label.length === 7 ? 'month' : 'day'}`}
          onPointerDown={pick}
          onPointerMove={pick}
          // A finger lifted keeps its day in view; a mouse leaving clears it.
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') setActive(null);
          }}
        >
          <line x1={0} x2={points.length * 10} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} stroke={GRID} strokeWidth={1} />
          {points.map((p, i) => {
            const h = Math.max(1, (Number(p.valueUsd) / max) * (HEIGHT - 8));
            return (
              <rect
                key={p.label}
                x={i * 10 + 2}
                y={HEIGHT - h}
                width={6}
                height={h}
                rx={1}
                fill={SERIES}
                opacity={active === i ? 1 : 0.8}
              />
            );
          })}
        </svg>
        {shown ? (
          <div className="pointer-events-none absolute top-0 right-0 rounded-md border border-line bg-page px-2 py-1 text-xs">
            <div className="font-semibold text-ink">{money.format(shown.valueUsd)}</div>
            <div className="text-sub">{describe(shown.label)}</div>
          </div>
        ) : null}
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
