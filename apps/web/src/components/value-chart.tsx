'use client';

import { useCallback, useId, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatDay, formatMonth, formatUsd } from '@/lib/format.ts';

/**
 * Value over time: one series, so no legend (the card names it). Edge to edge, as consumer apps
 * draw it: a 2px line over a soft area, three hairline levels labelled inside the plot, the end
 * dot ringed with the surface, crosshair and value on pointer, touch and keyboard. The exact values
 * stay readable without hover: the header shows the hovered point, and a table is there for
 * screen readers. The series color (#10b981) was validated on the dark surface.
 */
export interface ChartPoint {
  ts: string;
  totalUsd: string;
}

const SERIES = '#10b981';
const SURFACE = '#141416';
const GRID = '#27272a';
const PAD = { top: 12, bottom: 24 };
/** Phones get a shorter chart; it stays the width of the card. */
const TALL = 260;
const SHORT = 200;
const NARROW = 520;
/** Labels keep this distance from the card's edges. */
const EDGE = 12;

/** Over this span the axis shows months instead of days. */
const LONG_SPAN_MS = 400 * 86_400_000;

interface Scale {
  x: (index: number) => number;
  y: (value: number) => number;
  levels: number[];
}

/** Lowest, middle and highest value, with a little room above and below the line. */
function buildScale(values: number[], width: number, height: number): Scale {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.abs(max) || 1;
  const low = min - span * 0.08;
  const high = max + span * 0.12;
  const last = Math.max(values.length - 1, 1);
  const plot = height - PAD.top - PAD.bottom;
  return {
    // The end dot (radius 4.5 plus its ring) stays inside the card.
    x: (index) => (index / last) * (width - 7),
    y: (value) => PAD.top + (1 - (value - low) / (high - low)) * plot,
    levels: [max, (max + min) / 2, min],
  };
}

/** Width of the container, followed with a ResizeObserver (callback ref: it mounts late). */
function useWidth(): [(element: HTMLDivElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(640);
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

function xTickIndexes(count: number, narrow: boolean): number[] {
  if (count <= 1) return [0];
  const marks = Math.min(narrow ? 3 : 4, count);
  return Array.from({ length: marks }, (_, i) => Math.round((i * (count - 1)) / (marks - 1)));
}

function anchorFor(index: number, lastIndex: number): 'start' | 'middle' | 'end' {
  if (index === 0) return 'start';
  return index === lastIndex ? 'end' : 'middle';
}

/** Distinct compact labels for the three levels ("$1.8K"), full ones when compact would repeat. */
function levelLabels(levels: number[]): string[] {
  const compact = levels.map((v) => formatUsd(String(v), true));
  return new Set(compact).size === compact.length ? compact : levels.map((v) => formatUsd(String(v)));
}

function ScreenReaderTable({ points }: Readonly<{ points: ChartPoint[] }>): JSX.Element {
  return (
    <table className="sr-only">
      <tbody>
        {points.map((p) => (
          <tr key={p.ts}>
            <td>{formatDay(p.ts, true)}</td>
            <td>{formatUsd(p.totalUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface ValueChartProps {
  readonly points: ChartPoint[];
  readonly busy: boolean;
  /** The point under the pointer (null when it leaves): the header shows it. */
  readonly onActive?: ((point: ChartPoint | null) => void) | undefined;
}

export function ValueChart({ points, busy, onActive }: ValueChartProps): JSX.Element {
  const [ref, width] = useWidth();
  const [active, setActiveIndex] = useState<number | null>(null);
  const gradient = useId();
  if (points.length === 0) {
    return <p className="py-12 text-center text-sm text-zinc-500">No snapshots in this period yet.</p>;
  }
  const narrow = width < NARROW;
  const height = narrow ? SHORT : TALL;
  // Display only: the chart needs numbers; the exact values stay in the header and the table.
  const values = points.map((p) => Number(p.totalUsd));
  const scale = buildScale(values, width, height);
  const labels = levelLabels(scale.levels);
  const lastIndex = points.length - 1;
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${scale.x(i).toFixed(1)},${scale.y(v).toFixed(1)}`);
  const bottom = height - PAD.bottom;
  const area = `${line.join(' ')} L${scale.x(lastIndex).toFixed(1)},${String(bottom)} L0,${String(bottom)} Z`;
  const longSpan = Date.parse(points[lastIndex]?.ts ?? '') - Date.parse(points[0]?.ts ?? '') > LONG_SPAN_MS;
  const axisDate = (iso: string): string => (longSpan ? formatMonth(iso) : formatDay(iso));
  const shown = active === null ? undefined : points[active];

  const setActive = (index: number | null): void => {
    setActiveIndex(index);
    onActive?.(index === null ? null : (points[index] ?? null));
  };
  const pick = (event: PointerEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    setActive(Math.min(lastIndex, Math.max(0, Math.round(ratio * lastIndex))));
  };
  const keys = (event: KeyboardEvent<SVGSVGElement>): void => {
    if (event.key === 'ArrowLeft') setActive(Math.max(0, (active ?? lastIndex) - 1));
    else if (event.key === 'ArrowRight') setActive(Math.min(lastIndex, (active ?? lastIndex - 1) + 1));
    else if (event.key === 'Escape') setActive(null);
    else return;
    event.preventDefault();
  };
  const dot = active ?? lastIndex;

  return (
    <div ref={ref} className={cn('w-full min-w-0 transition-opacity', busy ? 'opacity-60' : '')}>
      <div className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Value over time: from ${formatUsd(points[0]?.totalUsd ?? '0')} to ${formatUsd(points[lastIndex]?.totalUsd ?? '0')}`}
          tabIndex={0}
          className="touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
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
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={SERIES} stopOpacity={0.28} />
              <stop offset="100%" stopColor={SERIES} stopOpacity={0} />
            </linearGradient>
          </defs>
          {scale.levels.map((level, index) => (
            <g key={index}>
              <line
                x1={0}
                x2={width}
                y1={scale.y(level)}
                y2={scale.y(level)}
                stroke={GRID}
                strokeWidth={1}
                strokeDasharray="2 4"
              />
              <text
                x={width - EDGE}
                y={scale.y(level) - 4}
                textAnchor="end"
                className="fill-zinc-500 text-[10px] tabular-nums"
              >
                {labels[index]}
              </text>
            </g>
          ))}
          <path d={area} fill={`url(#${gradient})`} />
          <path
            d={line.join(' ')}
            fill="none"
            stroke={SERIES}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {xTickIndexes(points.length, narrow).map((index) => (
            <text
              key={index}
              x={Math.min(Math.max(scale.x(index), EDGE), width - EDGE)}
              y={height - 6}
              textAnchor={anchorFor(index, lastIndex)}
              className="fill-zinc-500 text-[11px]"
            >
              {axisDate(points[index]?.ts ?? '')}
            </text>
          ))}
          {active === null ? null : (
            <line x1={scale.x(active)} x2={scale.x(active)} y1={PAD.top} y2={bottom} stroke="#52525b" strokeWidth={1} />
          )}
          <circle
            cx={scale.x(dot)}
            cy={scale.y(values[dot] ?? 0)}
            r={4.5}
            fill={SERIES}
            stroke={SURFACE}
            strokeWidth={2}
          />
        </svg>
        {shown && active !== null ? (
          <div
            className="pointer-events-none absolute top-0 rounded-md bg-zinc-900/90 px-2 py-1 text-[11px] text-zinc-300"
            style={{ left: Math.min(Math.max(scale.x(active) - 50, 0), width - 100) }}
          >
            {formatDay(shown.ts, true)}
          </div>
        ) : null}
      </div>
      <ScreenReaderTable points={points} />
    </div>
  );
}
