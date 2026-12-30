'use client';

import type { JSX } from 'react';
import { EDGE, PAD, SURFACE } from '@/components/chart-frame.tsx';
import { formatPrice } from '@/lib/format.ts';
import type { LevelKind, PlacedLevel } from '@/lib/price-chart.ts';
import { color } from '@/lib/theme.ts';

/** The lines of an order or of a bot over a price chart, each with its name and price on the left; no name, no text. */

const COLORS: Readonly<Record<LevelKind, string>> = {
  now: color('ink'),
  held: color('sub'),
  entry: color('ink'),
  'entry-long': color('gain'),
  'entry-short': color('loss'),
  'take-profit': color('gain'),
  stop: color('loss'),
  exit: color('warn'),
  liquidation: color('warn'),
  range: color('accent'),
};
/** Labels closer than this are moved apart, so two lines' prices never overlap. */
const LABEL_GAP = 15;

/** The labels' heights, top to bottom, each at least LABEL_GAP below the one above; a line without text takes no room. */
function spread(ys: readonly number[], levels: readonly PlacedLevel[]): number[] {
  const order = ys
    .map((y, i) => ({ y, i }))
    .filter(({ i }) => levels[i]?.label !== '')
    .sort((a, b) => a.y - b.y);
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
      {level.label === '' ? null : (
        <text
          x={EDGE}
          y={labelY - 3}
          className="text-tiny tabular-nums"
          fill={color}
          // Readable over the candles.
          stroke={SURFACE}
          strokeWidth={3}
          paintOrder="stroke"
        >
          {level.label} {formatPrice(String(level.price))}
          {arrow}
        </text>
      )}
    </g>
  );
}

/** `y` places a price on the chart; a level beyond the scale is written at the edge it is past. */
export function ChartLevels({
  levels,
  y,
  width,
  height,
}: Readonly<{
  levels: readonly PlacedLevel[];
  y: (price: number) => number;
  width: number;
  height: number;
}>): JSX.Element {
  const ys = levels.map((l) => {
    if (l.at === 'above') return PAD.top + 10;
    if (l.at === 'below') return height - PAD.bottom;
    return y(l.price);
  });
  const labelYs = spread(ys, levels);
  return (
    <>
      {levels.map((level, i) => (
        <LevelLine
          key={`${level.kind}-${String(i)}`}
          level={level}
          y={ys[i] ?? 0}
          labelY={labelYs[i] ?? 0}
          width={width}
        />
      ))}
    </>
  );
}
