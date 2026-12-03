'use client';

import type { JSX } from 'react';
import {
  anchorFor,
  axisFormatter,
  chartHeight,
  CROSSHAIR,
  EDGE,
  GRID,
  levelLabels,
  PAD,
  usePointer,
  useWidth,
  valueScale,
  xTickIndexes,
} from '@/components/chart-frame.tsx';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { cn } from '@/components/ui.tsx';
import { formatDay, formatUsd } from '@/lib/format.ts';

/**
 * Price candles (coin page): open, high, low and close of each period. Up and down differ by
 * shape as well as color, so color is never the only cue: a rising candle is hollow and green, a
 * falling one filled and red. Same frame as the line chart: levels inside the plot, crosshair and
 * O/H/L/C on pointer, touch and keyboard, a table for screen readers.
 */
export interface Candle {
  ts: string;
  open: string;
  high: string;
  low: string;
  close: string;
}

const UP = '#10b981';
const DOWN = '#f43f5e';
/** Body width as a share of each candle's band, and its limits in pixels. */
const BODY_SHARE = 0.6;
const BODY_MAX = 12;

function Tooltip({ candle }: Readonly<{ candle: Candle }>): JSX.Element {
  return (
    <>
      <span className="text-zinc-400">{formatDay(candle.ts, true)}</span>{' '}
      <span className="tabular-nums">
        O {formatUsd(candle.open)} · H {formatUsd(candle.high)} · L {formatUsd(candle.low)} · C{' '}
        {formatUsd(candle.close)}
      </span>
    </>
  );
}

function ScreenReaderTable({ candles }: Readonly<{ candles: Candle[] }>): JSX.Element {
  return (
    <table className="sr-only">
      <thead>
        <tr>
          <th>Time</th>
          <th>Open</th>
          <th>High</th>
          <th>Low</th>
          <th>Close</th>
        </tr>
      </thead>
      <tbody>
        {candles.map((c) => (
          <tr key={c.ts}>
            <td>{formatDay(c.ts, true)}</td>
            <td>{formatUsd(c.open)}</td>
            <td>{formatUsd(c.high)}</td>
            <td>{formatUsd(c.low)}</td>
            <td>{formatUsd(c.close)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface CandleChartProps {
  readonly candles: Candle[];
  readonly busy: boolean;
  /** Index of the candle under the pointer (null when it leaves): the header shows it. */
  readonly onActive?: ((index: number | null) => void) | undefined;
}

export function CandleChart({ candles, busy, onActive }: CandleChartProps): JSX.Element {
  const [ref, width] = useWidth();
  const pointer = usePointer(candles.length, onActive, true);
  if (candles.length === 0) {
    if (busy) return <ChartSkeleton />;
    return <p className="py-12 text-center text-sm text-zinc-500">No prices in this period yet.</p>;
  }
  const { height, narrow } = chartHeight(width);
  // Display only: the exact prices stay in the tooltip and the table.
  const highs = candles.map((c) => Number(c.high));
  const lows = candles.map((c) => Number(c.low));
  const scale = valueScale(Math.min(...lows), Math.max(...highs), height);
  const labels = levelLabels(scale.levels);
  const band = width / candles.length;
  const body = Math.max(1, Math.min(BODY_MAX, band * BODY_SHARE));
  const center = (index: number): number => (index + 0.5) * band;
  const lastIndex = candles.length - 1;
  const axisDate = axisFormatter(candles[0]?.ts ?? '', candles[lastIndex]?.ts ?? '');
  const active = pointer.index;
  const shown = active === null ? undefined : candles[active];
  const bottom = height - PAD.bottom;

  return (
    <div ref={ref} className={cn('w-full min-w-0 transition-opacity', busy ? 'opacity-60' : '')}>
      <div className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Price candles: from ${formatUsd(candles[0]?.open ?? '0')} to ${formatUsd(candles[lastIndex]?.close ?? '0')}`}
          tabIndex={0}
          className="touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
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
          {active === null ? null : (
            <line x1={center(active)} x2={center(active)} y1={PAD.top} y2={bottom} stroke={CROSSHAIR} strokeWidth={1} />
          )}
          {candles.map((c, index) => {
            const open = Number(c.open);
            const close = Number(c.close);
            const up = close >= open;
            const color = up ? UP : DOWN;
            const top = scale.y(Math.max(open, close));
            const x = center(index);
            return (
              <g key={c.ts}>
                <line
                  x1={x}
                  x2={x}
                  y1={scale.y(Number(c.high))}
                  y2={scale.y(Number(c.low))}
                  stroke={color}
                  strokeWidth={1}
                />
                <rect
                  x={x - body / 2}
                  y={top}
                  width={body}
                  height={Math.max(1, scale.y(Math.min(open, close)) - top)}
                  rx={body > 4 ? 1 : 0}
                  // Bodies too thin to be hollow are filled: the color alone tells them apart.
                  fill={up && body > 2 ? 'transparent' : color}
                  stroke={color}
                  strokeWidth={up && body > 2 ? 1 : 0}
                />
              </g>
            );
          })}
          {xTickIndexes(candles.length, narrow, (i) => axisDate(candles[i]?.ts ?? '')).map((index) => (
            <text
              key={index}
              x={Math.min(Math.max(center(index), EDGE), width - EDGE)}
              y={height - 6}
              textAnchor={anchorFor(index, lastIndex)}
              className="fill-zinc-500 text-[11px]"
            >
              {axisDate(candles[index]?.ts ?? '')}
            </text>
          ))}
        </svg>
        {shown ? (
          <div className="pointer-events-none absolute top-0 left-0 rounded-md bg-zinc-900/90 px-2 py-1 text-[11px] text-zinc-300">
            <Tooltip candle={shown} />
          </div>
        ) : null}
      </div>
      <ScreenReaderTable candles={candles} />
    </div>
  );
}
