'use client';

import { useId, type JSX } from 'react';
import {
  anchorFor,
  axisFormatter,
  chartHeight,
  CROSSHAIR,
  EDGE,
  levelLabels,
  MEASURING,
  momentFormatter,
  PAD,
  SURFACE,
  GRID,
  LEVELS_GUTTER,
  usePointer,
  useWidth,
  valueScale,
  xTickIndexes,
} from '@/components/chart-frame.tsx';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { cn } from '@/components/ui.tsx';
import { formatDay, formatUsd, type MoneyStyle } from '@/lib/format.ts';
import { color } from '@/lib/theme.ts';

/**
 * Value over time: one series, so no legend (the card names it). Edge to edge on phones, as consumer
 * apps draw it: a 2px line over a soft area, three hairline levels labelled at the right end (inside
 * the plot on phones), the end
 * dot ringed with the surface, crosshair and value on pointer, touch and keyboard. The exact values
 * stay readable without hover: the header shows the hovered point, and a table is there for
 * screen readers.
 */
export interface ChartPoint {
  ts: string;
  /** In dollars, or in the currency of `format`. */
  value: string;
}

/** How a value of the chart is written; dollars when not given. */
export type ChartFormat = (value: number, style: MoneyStyle) => string;
export const inDollars: ChartFormat = (value, style) => formatUsd(String(value), style === 'compact');

const SERIES = color('accent');

interface Scale {
  x: (index: number) => number;
  y: (value: number) => number;
  levels: number[];
}

/** Lowest, middle and highest value, with a little room above and below the line. */
function buildScale(values: number[], plot: number, height: number): Scale {
  const last = Math.max(values.length - 1, 1);
  return {
    x: (index) => (index / last) * plot,
    ...valueScale(Math.min(...values), Math.max(...values), height),
  };
}

function ScreenReaderTable({ points, format }: Readonly<{ points: ChartPoint[]; format: ChartFormat }>): JSX.Element {
  // A table ignores the 1px width of `sr-only` and would widen the page on phones: a div holds it.
  return (
    <div className="sr-only">
      <table>
        <tbody>
          {points.map((p) => (
            <tr key={p.ts}>
              <td>{formatDay(p.ts, true)}</td>
              <td>{format(Number(p.value), 'full')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface ValueChartProps {
  readonly points: ChartPoint[];
  readonly busy: boolean;
  /** The point under the pointer (null when it leaves): the header shows it. */
  readonly onActive?: ((point: ChartPoint | null) => void) | undefined;
  readonly format?: ChartFormat | undefined;
}

export function ValueChart({ points, busy, onActive, format = inDollars }: ValueChartProps): JSX.Element {
  const [ref, width] = useWidth();
  const gradient = useId();
  const { height, narrow } = chartHeight(width);
  // At least the end dot (radius 4.5 plus its ring) stays inside.
  const gutter = narrow ? 7 : LEVELS_GUTTER;
  const pointer = usePointer(
    points.length,
    (index) => onActive?.(index === null ? null : (points[index] ?? null)),
    false,
    gutter,
  );
  if (points.length === 0) {
    if (busy) return <ChartSkeleton />;
    return <p className="py-12 text-center text-sm text-mute">No snapshots in this period yet.</p>;
  }
  if (width === 0) return <div ref={ref} className={MEASURING} />;
  // Display only: the chart needs numbers; the exact values stay in the header and the table.
  const values = points.map((p) => Number(p.value));
  const plot = width - gutter;
  const scale = buildScale(values, plot, height);
  const labels = levelLabels(scale.levels, format);
  const lastIndex = points.length - 1;
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${scale.x(i).toFixed(1)},${scale.y(v).toFixed(1)}`);
  const bottom = height - PAD.bottom;
  const area = `${line.join(' ')} L${scale.x(lastIndex).toFixed(1)},${String(bottom)} L0,${String(bottom)} Z`;
  const axisDate = axisFormatter(points[0]?.ts ?? '', points[lastIndex]?.ts ?? '');
  const active = pointer.index;
  const shown = active === null ? undefined : points[active];
  const dot = active ?? lastIndex;

  return (
    <div ref={ref} className={cn('w-full min-w-0 transition-opacity', busy ? 'opacity-60' : '')}>
      <div className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Value over time: from ${format(values[0] ?? 0, 'full')} to ${format(values[lastIndex] ?? 0, 'full')}`}
          tabIndex={0}
          className="touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          onPointerMove={pointer.pick}
          onPointerDown={pointer.pick}
          onPointerLeave={() => {
            pointer.set(null);
          }}
          onKeyDown={pointer.keys}
          onBlur={() => {
            pointer.set(null);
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
                className="fill-mute text-tiny tabular-nums"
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
          {xTickIndexes(points.length, narrow, (i) => axisDate(points[i]?.ts ?? '')).map((index) => (
            <text
              key={index}
              x={Math.min(Math.max(scale.x(index), EDGE), width - EDGE)}
              y={height - 6}
              textAnchor={anchorFor(index, lastIndex)}
              className="fill-mute text-tiny"
            >
              {axisDate(points[index]?.ts ?? '')}
            </text>
          ))}
          {active === null ? null : (
            <line
              x1={scale.x(active)}
              x2={scale.x(active)}
              y1={PAD.top}
              y2={bottom}
              stroke={CROSSHAIR}
              strokeWidth={1}
            />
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
            className="pointer-events-none absolute top-0 rounded-md bg-panel/90 px-2 py-1 text-tiny whitespace-nowrap text-sub"
            style={{ left: Math.min(Math.max(scale.x(active) - 70, 0), plot - 140) }}
          >
            {momentFormatter(points.map((p) => p.ts))(shown.ts)}
          </div>
        ) : null}
      </div>
      <ScreenReaderTable points={points} format={format} />
    </div>
  );
}
