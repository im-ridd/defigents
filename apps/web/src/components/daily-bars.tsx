'use client';

import { useState, type JSX } from 'react';
import { formatDate, formatMonth, formatUsd } from '@/lib/format.ts';

/**
 * Value earned per day (or per month on long periods): one series of thin bars, so no legend (the
 * card title names it). Same rules as the value chart: one validated hue on the dark surface,
 * hairline baseline, hover/focus tooltip with the exact value, and a table view for every bar.
 */
export interface BarPoint {
  /** `YYYY-MM-DD` or `YYYY-MM`. */
  label: string;
  valueUsd: string;
}

const HEIGHT = 160;
const SERIES = '#10b981';
const GRID = '#27272a';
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

export function DailyBars({ points }: Readonly<{ points: BarPoint[] }>): JSX.Element {
  const [active, setActive] = useState<number | null>(null);
  if (points.length === 0) return <p className="text-sm text-zinc-500">No rewards in this period.</p>;
  const max = Math.max(...points.map((p) => Number(p.valueUsd)), 0.01);
  const shown = active === null ? undefined : points[active];
  return (
    <div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${String(points.length * 10)} ${String(HEIGHT)}`}
          preserveAspectRatio="none"
          className="h-40 w-full"
          role="img"
          aria-label={`Earned per ${points[0]?.label.length === 7 ? 'month' : 'day'}`}
          onPointerLeave={() => {
            setActive(null);
          }}
        >
          <line x1={0} x2={points.length * 10} y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} stroke={GRID} strokeWidth={1} />
          {points.map((p, i) => {
            const h = Math.max(1, (Number(p.valueUsd) / max) * (HEIGHT - 8));
            return (
              <g
                key={p.label}
                onPointerEnter={() => {
                  setActive(i);
                }}
              >
                {/* Hit target taller and wider than the bar. */}
                <rect x={i * 10} y={0} width={10} height={HEIGHT} fill="transparent" />
                <rect
                  x={i * 10 + 2}
                  y={HEIGHT - h}
                  width={6}
                  height={h}
                  rx={1}
                  fill={SERIES}
                  opacity={active === i ? 1 : 0.8}
                />
              </g>
            );
          })}
        </svg>
        {shown ? (
          <div className="pointer-events-none absolute top-0 right-0 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs">
            <div className="font-semibold text-zinc-100">{formatUsd(shown.valueUsd)}</div>
            <div className="text-zinc-400">{describe(shown.label)}</div>
          </div>
        ) : null}
      </div>
      <details className="mt-2 text-xs text-zinc-500">
        <summary className="cursor-pointer">Show as table</summary>
        <table className="mt-2 w-full">
          <tbody>
            {points.map((p) => (
              <tr key={p.label} className="border-t border-zinc-800">
                <td className="py-1 pr-4">{describe(p.label)}</td>
                <td className="py-1 text-right tabular-nums">{formatUsd(p.valueUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
