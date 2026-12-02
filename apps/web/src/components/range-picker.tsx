'use client';

import type { HistoryRange } from '@defigents/api-contract';
import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

/** Period of a chart: the same five ranges everywhere. */
export function RangePicker({
  value,
  onChange,
}: Readonly<{ value: HistoryRange; onChange: (r: HistoryRange) => void }>): JSX.Element {
  return (
    <div role="group" aria-label="Period" className="flex gap-1 rounded-lg bg-zinc-950/60 p-1">
      {RANGES.map((range) => (
        <button
          key={range.value}
          type="button"
          aria-pressed={value === range.value}
          onClick={() => {
            onChange(range.value);
          }}
          className={cn(
            'rounded-md px-3 py-1 text-xs font-medium',
            value === range.value ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
          )}
        >
          {range.label}
        </button>
      ))}
    </div>
  );
}

/** Change over the range, as signed percentage: display only. */
export function Change({
  points,
  range,
}: Readonly<{ points: readonly { totalUsd: string }[]; range: HistoryRange }>): JSX.Element | null {
  const first = Number(points[0]?.totalUsd ?? '0');
  const last = Number(points.at(-1)?.totalUsd ?? '0');
  if (points.length < 2 || first === 0) return null;
  const change = ((last - first) / first) * 100;
  const up = change >= 0;
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-sm font-medium tabular-nums',
        up ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/10 text-red-300',
      )}
    >
      {up ? '▲' : '▼'} {Math.abs(change).toLocaleString('en-US', { maximumFractionDigits: 2 })}%
      <span className="ml-1 font-normal text-zinc-500">{range}</span>
    </span>
  );
}
