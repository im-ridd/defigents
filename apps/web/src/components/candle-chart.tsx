'use client';

import type { JSX } from 'react';
import {
  anchorFor,
  axisFormatter,
  chartHeight,
  CROSSHAIR,
  EDGE,
  levelLabels,
  MEASURING,
  MEASURING_TALL,
  momentFormatter,
  PAD,
  SURFACE,
  usePointer,
  useWidth,
  valueScale,
  xTickIndexes,
} from '@/components/chart-frame.tsx';
import { ChartLevels } from '@/components/chart-levels.tsx';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { cn } from '@/components/ui.tsx';
import type { ChartMark } from '@/lib/bots.ts';
import { LevelLines, LevelValues, valuesStretch } from '@/components/chart-values.tsx';
import { placeLabels, type Drawn } from '@/lib/chart-labels.ts';
import { formatDay } from '@/lib/format.ts';
import { chartScale, type ChartLevel } from '@/lib/price-chart.ts';
import { color } from '@/lib/theme.ts';
import { inDollars, type ChartFormat } from './value-chart.tsx';

/**
 * Price candles (coin page): open, high, low and close of each period, rising ones filled green
 * and falling ones filled red (the user's choice of 2026-12-03, as exchanges draw them). Color is
 * not the only cue: a table carries O/H/L/C for screen readers. The pointer shows the moment (day,
 * year, time), the price is in the page's header. Same
 * frame as the line chart: levels written over the right end where no candle is, crosshair on pointer, touch and keyboard.
 */
export interface Candle {
  ts: string;
  open: string;
  high: string;
  low: string;
  close: string;
}

const UP = color('gain');
const DOWN = color('loss');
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

const MARK_COLOR: Readonly<Record<ChartMark['kind'], string>> = { long: UP, short: DOWN, close: color('ink') };

/** Where a bot opened (an arrow in the direction it traded) or closed (a ring), at the price it got. */
function TradeMark({ kind, x, y }: Readonly<{ kind: ChartMark['kind']; x: number; y: number }>): JSX.Element {
  const paint = { fill: MARK_COLOR[kind], stroke: SURFACE, strokeWidth: 1.5 };
  if (kind === 'close') {
    return <circle cx={x} cy={y} r={4} fill={SURFACE} stroke={MARK_COLOR.close} strokeWidth={2} />;
  }
  const tip = kind === 'long' ? -6 : 6;
  return <path d={`M${String(x)},${String(y + tip)} l6,${String(-2 * tip)} h-12 z`} {...paint} />;
}

const NO_LEVELS: readonly ChartLevel[] = [];
const NO_MARKS: readonly ChartMark[] = [];

export interface CandleChartProps {
  readonly candles: Candle[];
  readonly busy: boolean;
  /** Index of the candle under the pointer (null when it leaves): the header shows it. */
  readonly onActive?: ((index: number | null) => void) | undefined;
  /** How a price is written; dollars when not given. */
  readonly format?: ChartFormat | undefined;
  /** Lines over the candles (a bot's entries and exits), and the trades it made. */
  readonly levels?: readonly ChartLevel[] | undefined;
  readonly marks?: readonly ChartMark[] | undefined;
  /** The chart its page is about: taller. */
  readonly tall?: boolean | undefined;
}

export function CandleChart({
  candles,
  busy,
  onActive,
  format = inDollars,
  levels = NO_LEVELS,
  marks = NO_MARKS,
  tall = false,
}: CandleChartProps): JSX.Element {
  const [ref, width] = useWidth();
  const pointer = usePointer(candles.length, onActive, true);
  if (candles.length === 0) {
    if (busy) return <ChartSkeleton size={tall ? 'tall' : 'usual'} />;
    return <p className="py-12 text-center text-sm text-mute">No prices in this period yet.</p>;
  }
  if (width === 0) return <div ref={ref} className={tall ? MEASURING_TALL : MEASURING} />;
  const { height, narrow } = chartHeight(width, tall);
  // Display only: the exact prices stay in the tooltip and the table.
  const highs = candles.map((c) => Number(c.high));
  const lows = candles.map((c) => Number(c.low));
  // Lines near the prices widen the scale, the far ones are written at the edge.
  const placed = chartScale([...lows, ...highs], levels);
  const min = placed?.min ?? Math.min(...lows);
  const max = placed?.max ?? Math.max(...highs);
  const y = valueScale(min, max, height);
  const band = width / candles.length;
  const body = Math.max(1, Math.min(BODY_MAX, band * BODY_SHARE));
  const center = (index: number): number => (index + 0.5) * band;
  const labels = placeLabels({
    min,
    max,
    y,
    write: (values) => levelLabels(values, format),
    drawnUnder: (textWidth) => {
      const { from, to } = valuesStretch(width, textWidth);
      const behind = candles.filter((_, index) => center(index) + body / 2 >= from && center(index) - body / 2 <= to);
      return [
        ...behind.map((c): Drawn => ({ top: y(Number(c.high)), bottom: y(Number(c.low)) })),
        ...(placed?.levels ?? [])
          .filter((level) => level.at === 'inside')
          .map((level): Drawn => ({ top: y(level.price), bottom: y(level.price) })),
      ];
    },
  });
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
          <LevelLines labels={labels} width={width} />
          {active === null ? null : (
            <line x1={center(active)} x2={center(active)} y1={PAD.top} y2={bottom} stroke={CROSSHAIR} strokeWidth={1} />
          )}
          {candles.map((c, index) => {
            const open = Number(c.open);
            const close = Number(c.close);
            const up = close >= open;
            const color = up ? UP : DOWN;
            const top = y(Math.max(open, close));
            const x = center(index);
            return (
              <g key={c.ts}>
                <line x1={x} x2={x} y1={y(Number(c.high))} y2={y(Number(c.low))} stroke={color} strokeWidth={1} />
                <rect
                  x={x - body / 2}
                  y={top}
                  width={body}
                  height={Math.max(1, y(Math.min(open, close)) - top)}
                  rx={body > 4 ? 1 : 0}
                  fill={color}
                />
              </g>
            );
          })}
          {placed ? <ChartLevels levels={placed.levels} y={y} width={width} height={height} /> : null}
          {marks.map((mark) => (
            <TradeMark
              key={`${mark.kind}-${String(mark.index)}-${String(mark.price)}`}
              kind={mark.kind}
              x={center(mark.index)}
              y={y(mark.price)}
            />
          ))}
          <LevelValues labels={labels} width={width} />
          {xTickIndexes(candles.length, narrow, (i) => axisDate(candles[i]?.ts ?? '')).map((index) => (
            <text
              key={index}
              x={Math.min(Math.max(center(index), EDGE), width - EDGE)}
              y={height - 6}
              textAnchor={anchorFor(index, lastIndex)}
              className="fill-mute text-tiny"
            >
              {axisDate(candles[index]?.ts ?? '')}
            </text>
          ))}
        </svg>
        {shown && active !== null ? (
          // The moment only: the price is in the header above the chart.
          <div
            className="pointer-events-none absolute top-0 rounded-md bg-panel/90 px-2 py-1 text-tiny whitespace-nowrap text-sub"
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
