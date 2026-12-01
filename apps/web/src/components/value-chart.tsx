'use client';

import { useCallback, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatDay, formatMonth, formatUsd } from '@/lib/format.ts';

/**
 * Total value over time: one series, so no legend (the card title names it). Built by hand in SVG
 * following the dataviz rules: 2px line, hairline grid, end dot with a surface ring, value at the
 * end, crosshair + tooltip on pointer and keyboard, and a table view so nothing depends on hover.
 * The series color (#10b981) was validated against the dark surface (lightness band and 3:1 contrast).
 */
export interface ChartPoint {
  ts: string;
  totalUsd: string;
}

const HEIGHT = 240;
const PAD = { top: 16, right: 84, bottom: 28, left: 72 };
const SERIES = '#10b981';
const SURFACE = '#141416';
const GRID = '#27272a';
const TICKS = 4;

interface Scale {
  x: (index: number) => number;
  y: (value: number) => number;
  ticks: number[];
}

/** Over this span the axis shows months instead of days. */
const LONG_SPAN_MS = 400 * 86_400_000;

/** Round tick step (1, 2 or 5 × 10^n) covering the range in about TICKS steps. */
function niceStep(range: number): number {
  const raw = range / TICKS || 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  if (unit <= 1) return power;
  if (unit <= 2) return 2 * power;
  return unit <= 5 ? 5 * power : 10 * power;
}

/** Compact tick labels ("$1.8K"), or full ones when compact labels would repeat (a flat period). */
function tickLabels(ticks: number[]): string[] {
  const compact = ticks.map((tick) => formatUsd(String(tick), true));
  if (new Set(compact).size === compact.length) return compact;
  const whole = ticks.map((tick) => formatUsd(String(Math.round(tick))));
  return new Set(whole).size === whole.length ? whole : ticks.map((tick) => formatUsd(String(tick)));
}

function buildScale(values: number[], width: number): Scale {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = niceStep(max - min || Math.abs(max) || 1);
  const low = Math.floor(min / step) * step;
  const high = Math.max(Math.ceil(max / step) * step, low + step);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const last = Math.max(values.length - 1, 1);
  return {
    x: (index) => PAD.left + (index / last) * plotWidth,
    y: (value) => PAD.top + (1 - (value - low) / (high - low)) * plotHeight,
    ticks,
  };
}

/**
 * Width of the chart container, followed with a ResizeObserver. A callback ref, because the
 * container appears only once there are points to draw: the first render may be the empty state.
 */
function useWidth(): [(element: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(640);
  const ref = useCallback((element: HTMLDivElement | null) => {
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

function xTickIndexes(count: number): number[] {
  if (count <= 1) return [0];
  const marks = Math.min(4, count);
  return Array.from({ length: marks }, (_, i) => Math.round((i * (count - 1)) / (marks - 1)));
}

/** First and last date labels hug the plot edges so they never overflow it. */
function anchorFor(index: number, lastIndex: number): 'start' | 'middle' | 'end' {
  if (index === 0) return 'start';
  return index === lastIndex ? 'end' : 'middle';
}

function Tooltip({ point, left }: Readonly<{ point: ChartPoint; left: number }>): JSX.Element {
  return (
    <div
      className="pointer-events-none absolute top-2 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs shadow-lg"
      style={{ left }}
    >
      <div className="text-sm font-semibold text-zinc-100">{formatUsd(point.totalUsd)}</div>
      <div className="text-zinc-400">{formatDay(point.ts, true)}</div>
    </div>
  );
}

function DataTable({ points }: Readonly<{ points: ChartPoint[] }>): JSX.Element {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">Show the data as a table</summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <table className="w-full text-left tabular-nums">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1 pr-4">Date</th>
              <th className="py-1 text-right">Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {points.map((p) => (
              <tr key={p.ts}>
                <td className="py-1 pr-4">{formatDay(p.ts, true)}</td>
                <td className="py-1 text-right">{formatUsd(p.totalUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function ValueChart({ points, busy }: Readonly<{ points: ChartPoint[]; busy: boolean }>): JSX.Element {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  if (points.length === 0) {
    return <p className="py-12 text-center text-sm text-zinc-500">No snapshots in this period yet.</p>;
  }
  // Display only: the chart needs numbers; the exact values stay in tooltip, labels and table.
  const values = points.map((p) => Number(p.totalUsd));
  const scale = buildScale(values, width);
  const labels = tickLabels(scale.ticks);
  const path = values
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${scale.x(i).toFixed(1)},${scale.y(v).toFixed(1)}`)
    .join(' ');
  const lastIndex = points.length - 1;
  const lastValue = values[lastIndex] ?? 0;
  // Ranges of many months show month and year on the axis: days alone would repeat across years.
  const longSpan = Date.parse(points[lastIndex]?.ts ?? '') - Date.parse(points[0]?.ts ?? '') > LONG_SPAN_MS;
  const axisDate = (iso: string): string => (longSpan ? formatMonth(iso) : formatDay(iso));
  const shown = active === null ? undefined : points[active];

  const pick = (event: PointerEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left - PAD.left) / (box.width - PAD.left - PAD.right);
    setActive(Math.min(lastIndex, Math.max(0, Math.round(ratio * lastIndex))));
  };
  const keys = (event: KeyboardEvent<SVGSVGElement>): void => {
    if (event.key === 'ArrowLeft') setActive((i) => Math.max(0, (i ?? lastIndex) - 1));
    else if (event.key === 'ArrowRight') setActive((i) => Math.min(lastIndex, (i ?? lastIndex - 1) + 1));
    else if (event.key === 'Escape') setActive(null);
    else return;
    event.preventDefault();
  };

  return (
    <div ref={ref} className={cn('w-full min-w-0', busy ? 'opacity-60 transition-opacity' : 'transition-opacity')}>
      <div className="relative">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Total value over time: from ${formatUsd(points[0]?.totalUsd ?? '0')} to ${formatUsd(points[lastIndex]?.totalUsd ?? '0')}`}
          tabIndex={0}
          className="touch-none outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => {
            setActive(null);
          }}
          onKeyDown={keys}
          onBlur={() => {
            setActive(null);
          }}
        >
          {scale.ticks.map((tick, index) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={scale.y(tick)}
                y2={scale.y(tick)}
                stroke={GRID}
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={scale.y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-zinc-500 text-[11px] tabular-nums"
              >
                {labels[index]}
              </text>
            </g>
          ))}
          {xTickIndexes(points.length).map((index) => (
            <text
              key={index}
              x={scale.x(index)}
              y={HEIGHT - 8}
              textAnchor={anchorFor(index, lastIndex)}
              className="fill-zinc-500 text-[11px]"
            >
              {axisDate(points[index]?.ts ?? '')}
            </text>
          ))}
          <path d={path} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle
            cx={scale.x(lastIndex)}
            cy={scale.y(lastValue)}
            r={4}
            fill={SERIES}
            stroke={SURFACE}
            strokeWidth={2}
          />
          <text
            x={scale.x(lastIndex) + 8}
            y={scale.y(lastValue)}
            dy="0.32em"
            className="fill-zinc-200 text-xs font-medium"
          >
            {formatUsd(points[lastIndex]?.totalUsd ?? '0')}
          </text>
          {active === null ? null : (
            <g>
              <line
                x1={scale.x(active)}
                x2={scale.x(active)}
                y1={PAD.top}
                y2={HEIGHT - PAD.bottom}
                stroke="#52525b"
                strokeWidth={1}
              />
              <circle
                cx={scale.x(active)}
                cy={scale.y(values[active] ?? 0)}
                r={4}
                fill={SERIES}
                stroke={SURFACE}
                strokeWidth={2}
              />
            </g>
          )}
        </svg>
        {shown && active !== null ? <Tooltip point={shown} left={scale.x(active)} /> : null}
      </div>
      <DataTable points={points} />
    </div>
  );
}
