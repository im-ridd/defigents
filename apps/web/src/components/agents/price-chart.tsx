'use client';

import type { VenueCandlesRange, VenueCandleView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { EDGE, GRID, PAD, useWidth } from '@/components/chart-frame.tsx';
import { Toggle } from '@/components/ui.tsx';
import { formatPrice } from '@/lib/format.ts';
import { chartScale, type ChartLevel, type LevelKind, type PlacedLevel } from '@/lib/price-chart.ts';

const HEIGHT = 170;
const SERIES = '#a1a1aa';
const COLORS: Readonly<Record<LevelKind, string>> = {
  entry: '#e4e4e7',
  'take-profit': '#34d399',
  stop: '#f87171',
  liquidation: '#fbbf24',
};
/** Labels closer than this are moved apart, so two lines' prices never overlap. */
const LABEL_GAP = 13;

export const RANGES: readonly { value: VenueCandlesRange; label: string }[] = [
  { value: '1d', label: '1D' },
  { value: '1w', label: '1W' },
  { value: '1m', label: '1M' },
];

/** The labels' heights, top to bottom, each at least LABEL_GAP below the one above. */
function spread(ys: readonly number[]): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  let last = Number.NEGATIVE_INFINITY;
  const out = [...ys];
  for (const { y, i } of order) {
    const placed = Math.max(y, last + LABEL_GAP);
    out[i] = placed;
    last = placed;
  }
  return out;
}

function LevelLine({
  level,
  y,
  labelY,
  width,
}: Readonly<{ level: PlacedLevel; y: number; labelY: number; width: number }>): JSX.Element {
  const color = COLORS[level.kind];
  const arrow = { inside: '', above: ' ↑', below: ' ↓' }[level.at];
  return (
    <g>
      {level.at === 'inside' ? (
        <line x1={0} x2={width} y1={y} y2={y} stroke={color} strokeWidth={1} strokeDasharray="4 4" opacity={0.8} />
      ) : null}
      <text x={EDGE} y={labelY - 3} className="text-[10px] tabular-nums" fill={color}>
        {level.label} {formatPrice(String(level.price))}
        {arrow}
      </text>
    </g>
  );
}

/**
 * The price of the market over the range chosen (Agents 3-10c), with the order's lines: entry, take
 * profits, stop and liquidation. A line beyond the prices is written at the edge with an arrow.
 */
export function PriceChart({
  candles,
  levels,
  range,
  busy,
  failed,
  onRange,
}: Readonly<{
  candles: readonly VenueCandleView[] | undefined;
  levels: readonly ChartLevel[];
  range: VenueCandlesRange;
  busy: boolean;
  failed: boolean;
  onRange: (range: VenueCandlesRange) => void;
}>): JSX.Element {
  const [ref, width] = useWidth();
  const closes = (candles ?? []).map((c) => Number(c.close));
  const scale = chartScale(closes, levels);
  let body: JSX.Element;
  if (failed) body = <p className="py-12 text-center text-xs text-zinc-500">No chart right now.</p>;
  else if (!scale || width === 0) body = <div className="h-[170px] animate-pulse rounded-lg bg-zinc-900/60" />;
  else {
    const span = scale.max - scale.min || scale.max * 0.01;
    const low = scale.min - span * 0.06;
    const high = scale.max + span * 0.06;
    const plot = HEIGHT - PAD.top - PAD.bottom;
    const y = (value: number): number => PAD.top + (1 - (value - low) / (high - low)) * plot;
    const x = (index: number): number => (closes.length <= 1 ? 0 : (index / (closes.length - 1)) * width);
    const line = closes.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const ys = scale.levels.map((l) => {
      if (l.at === 'above') return PAD.top + 10;
      if (l.at === 'below') return HEIGHT - PAD.bottom;
      return y(l.price);
    });
    const labelYs = spread(ys);
    const last = closes.at(-1) ?? 0;
    body = (
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Price over the range, now ${formatPrice(String(last))}`}
        className={busy ? 'opacity-60' : ''}
      >
        <line x1={0} x2={width} y1={HEIGHT - PAD.bottom} y2={HEIGHT - PAD.bottom} stroke={GRID} strokeWidth={1} />
        <path d={line} fill="none" stroke={SERIES} strokeWidth={1.5} strokeLinejoin="round" />
        <circle cx={x(closes.length - 1)} cy={y(last)} r={3.5} fill={SERIES} />
        {scale.levels.map((level, i) => (
          <LevelLine
            key={`${level.kind}-${String(i)}`}
            level={level}
            y={ys[i] ?? 0}
            labelY={labelYs[i] ?? 0}
            width={width}
          />
        ))}
        <text x={width - EDGE} y={HEIGHT - 6} textAnchor="end" className="fill-zinc-500 text-[10px] tabular-nums">
          {formatPrice(String(last))}
        </text>
      </svg>
    );
  }
  return (
    <div className="space-y-2 rounded-lg bg-zinc-950/60 p-2">
      <div className="flex justify-end">
        <Toggle label="Chart range" options={RANGES} value={range} onChange={onRange} />
      </div>
      <div ref={ref} className="w-full min-w-0">
        {body}
      </div>
    </div>
  );
}
