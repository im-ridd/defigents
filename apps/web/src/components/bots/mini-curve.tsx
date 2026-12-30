import type { ReturnCurve } from '@defigents/api-contract';
import type { JSX } from 'react';
import { signedPercent } from '@/lib/pnl.ts';
import { color } from '@/lib/theme.ts';

const WIDTH = 320;
const HEIGHT = 64;
const PAD = 4;
/** The same line as the full charts, over the start's level. */
const SERIES = color('accent');
const BASE = color('edge');

/** The shape of a curve of returns, for a card: no axes, the start's level as a dashed line. */
export function MiniCurve({ curve }: Readonly<{ curve: ReturnCurve }>): JSX.Element | null {
  const last = curve.length - 1;
  if (last < 1) return null;
  const values = curve.map((p) => p.value);
  const low = Math.min(0, ...values);
  const span = Math.max(0, ...values) - low || 1;
  const x = (index: number): string => ((index / last) * WIDTH).toFixed(1);
  const y = (value: number): string => (HEIGHT - PAD - ((value - low) / span) * (HEIGHT - 2 * PAD)).toFixed(1);
  const line = values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
  return (
    <svg
      role="img"
      aria-label={`Result over time, ending at ${signedPercent((values[last] ?? 0) * 100)}`}
      viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
      preserveAspectRatio="none"
      className="h-16 w-full"
    >
      <line
        x1={0}
        x2={WIDTH}
        y1={y(0)}
        y2={y(0)}
        stroke={BASE}
        strokeDasharray="3 4"
        vectorEffect="non-scaling-stroke"
      />
      <polygon
        points={`0,${String(HEIGHT)} ${line} ${String(WIDTH)},${String(HEIGHT)}`}
        fill={SERIES}
        fillOpacity={0.1}
      />
      <polyline
        points={line}
        fill="none"
        stroke={SERIES}
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
