'use client';

import type { JSX } from 'react';
import { GRID, SURFACE } from '@/components/chart-frame.tsx';
import type { LevelLabel } from '@/lib/chart-labels.ts';

/** The values end here, short of the dot at the end of a line. */
const FROM_END = 16;
/** Air on both sides of a value. */
const AIR = 4;

/** From where to where, across the chart, values this wide are written. */
export function valuesStretch(width: number, textWidth: number): { from: number; to: number } {
  const to = width - FROM_END;
  return { from: to - textWidth - AIR, to: to + AIR };
}

/** The thin lines of the levels: under the chart. */
export function LevelLines({ labels, width }: Readonly<{ labels: readonly LevelLabel[]; width: number }>): JSX.Element {
  return (
    <>
      {labels.map(({ value, y }) => (
        <line key={value} x1={0} x2={width} y1={y} y2={y} stroke={GRID} strokeWidth={1} strokeDasharray="2 4" />
      ))}
    </>
  );
}

/** Their values at the right end: over the chart, outlined only when the drawing leaves no free place. */
export function LevelValues({
  labels,
  width,
}: Readonly<{ labels: readonly LevelLabel[]; width: number }>): JSX.Element {
  return (
    <>
      {labels.map(({ value, text, textY, clear }) => (
        <text
          key={value}
          x={width - FROM_END}
          y={textY}
          textAnchor="end"
          className="pointer-events-none fill-sub text-tiny tabular-nums"
          {...(clear ? {} : { stroke: SURFACE, strokeWidth: 4, paintOrder: 'stroke' })}
        >
          {text}
        </text>
      ))}
    </>
  );
}
