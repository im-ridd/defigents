'use client';

import type { JSX } from 'react';
import { formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

/**
 * Categorical hues for the parts of one whole, in a fixed order (never cycled), validated for the
 * dark surface: lightness band, chroma, colour-blind separation of neighbours, contrast.
 */
export const PART_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05'] as const;

export interface Segment {
  readonly key: string;
  readonly label: string;
  readonly valueUsd: string;
  /** Percent of the whole. */
  readonly share: string;
  readonly color: string;
}

/** Parts too narrow for their share written inside: the legend has it. */
const LABEL_MIN_SHARE = 9;

/**
 * One whole split into a few parts, at a glance: a tall bar of blocks with the share written on
 * the wide ones, and a legend that names every part with its share and value (colour is never
 * the only way to tell them apart).
 */
export function SegmentBar({
  segments,
  label,
}: Readonly<{ segments: readonly Segment[]; label: string }>): JSX.Element {
  const money = useMoney();
  const parts = segments.filter((s) => Number(s.share) > 0);
  if (parts.length === 0) return <p className="text-sm text-zinc-500">Nothing valued yet.</p>;
  return (
    <div>
      <div
        role="img"
        aria-label={[label, ...parts.map((p) => [p.label, formatPercent(p.share)].join(' '))].join(', ')}
        className="flex h-7 w-full gap-0.5 overflow-hidden"
      >
        {parts.map((part) => (
          <div
            key={part.key}
            title={`${part.label}: ${formatPercent(part.share)} · ${money.format(part.valueUsd)}`}
            className="flex min-w-0 items-center rounded px-2 text-xs font-semibold text-white"
            style={{ flexBasis: `${part.share}%`, flexGrow: 0, flexShrink: 1, background: part.color }}
          >
            {Number(part.share) >= LABEL_MIN_SHARE ? (
              <span className="truncate">{formatPercent(String(Math.round(Number(part.share))))}</span>
            ) : null}
          </div>
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-y-1.5 text-sm">
        {parts.map((part) => (
          <li key={part.key} className="flex min-w-0 items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: part.color }} />
              <span className="truncate text-zinc-300">{part.label}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <span className="text-zinc-100">{formatPercent(part.share)}</span>
              <span className="ml-2 text-xs text-zinc-500">{money.format(part.valueUsd)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
