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
  MEASURING,
  momentFormatter,
  PAD,
  usePointer,
  useWidth,
  valueScale,
  xTickIndexes,
} from '@/components/chart-frame.tsx';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { cn } from '@/components/ui.tsx';
import { formatDay } from '@/lib/format.ts';
import { inDollars, type ChartFormat } from './value-chart.tsx';

/**
 * Price candles (coin page): open, high, low and close of each period, rising ones filled green
 * and falling ones filled red (the user's choice of 2026-12-03, as exchanges draw them). Color is
 * not the only cue: a table carries O/H/L/C for screen readers. The pointer shows the moment (day,
 * year, time), the price is in the page's header. Same
 * frame as the line chart: levels inside the plot, crosshair on pointer, touch and keyboard.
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

function ScreenReaderTable({ candles, format }: Readonly<{ candles: Candle[]; format: ChartFormat }>): JSX.Element {
  // A table ignores the 1px width of `sr-only` and would widen the page on phones: a div holds it.
  return (
    <div className="sr-only">
      <table>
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
              <td>{format(Number(c.open), 'full')}</td>
              <td>{format(Number(c.high), 'full')}</td>
              <td>{format(Number(c.low), 'full')}</td>
              <td>{format(Number(c.close), 'full')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface CandleChartProps {
  readonly candles: Candle[];
  readonly busy: boolean;
  /** Index of the candle under the pointer (null when it leaves): the header shows it. */
  readonly onActive?: ((index: number | null) => void) | undefined;
  /** How a price is written; dollars when not given. */
  readonly format?: ChartFormat | undefined;
}

export function CandleChart({ candles, busy, onActive, format = inDollars }: CandleChartProps): JSX.Element {
  const [ref, width] = useWidth();
  const pointer = usePointer(candles.length, onActive, true);
  if (candles.length === 0) {
    if (busy) return <ChartSkeleton />;
    return <p className="py-12 text-center text-sm text-zinc-500">No prices in this period yet.</p>;
  }
  if (width === 0) return <div ref={ref} className={MEASURING} />;
  const { height, narrow } = chartHeight(width);
  // Display only: the exact prices stay in the tooltip and the table.
  const highs = candles.map((c) => Number(c.high));
  const lows = candles.map((c) => Number(c.low));
  const scale = valueScale(Math.min(...lows), Math.max(...highs), height);
  const labels = levelLabels(scale.levels, format);
  const band = width / candles.length;
  const body = Math.max(1, Math.min(BODY_MAX, band * BODY_SHARE));
  const center = (index: number): number => (index + 0.5) * band;
  const lastIndex = candles.length - 1;
  const axisDate = axisFormatter(candles[0]?.ts ?? '', candles[lastIndex]?.ts ?? '');
  const active = pointer.index;
  const shown = active === null ? undefined : candles[active];
  const moment = momentFormatter(candles.map((c) => c.ts));
  const bottom = height - PAD.bottom;

  return (
    <div ref={ref} className={cn('w-full min-w-0 transition-opacity', busy ? 'opacity-60' : '')}>
      <div className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Price candles: from ${format(Number(candles[0]?.open ?? '0'), 'full')} to ${format(Number(candles[lastIndex]?.close ?? '0'), 'full')}`}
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
                  fill={color}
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
        {shown && active !== null ? (
          // The moment only: the price is in the header above the chart.
          <div
            className="pointer-events-none absolute top-0 rounded-md bg-zinc-900/90 px-2 py-1 text-[11px] whitespace-nowrap text-zinc-300"
            style={{ left: Math.min(Math.max(center(active) - 70, 0), width - 140) }}
          >
            {moment(shown.ts)}
          </div>
        ) : null}
      </div>
      <ScreenReaderTable candles={candles} format={format} />
    </div>
  );
}
