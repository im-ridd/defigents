'use client';

import type { HistoryRange } from '@defigents/api-contract';
import type { JSX } from 'react';
import { cn, Toggle } from '@/components/ui.tsx';
import { formatUsdFine } from '@/lib/format.ts';
import { useFlagPreference } from '@/lib/preferences.ts';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '1d', label: '1D' },
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

/** Period of a chart: the same ranges everywhere. */
export function RangePicker({
  value,
  onChange,
}: Readonly<{ value: HistoryRange; onChange: (r: HistoryRange) => void }>): JSX.Element {
  return <Toggle label="Period" options={RANGES} value={value} onChange={onChange} />;
}

/**
 * Change over the range: in percent, or in dollars after a click (the choice is remembered on this
 * device). Display only: the exact values are in the header and the table.
 */
export function Change({
  points,
  range,
}: Readonly<{ points: readonly { totalUsd: string }[]; range: HistoryRange }>): JSX.Element | null {
  const [inUsd, setInUsd] = useFlagPreference('change-in-usd', false);
  const first = Number(points[0]?.totalUsd ?? '0');
  const last = Number(points.at(-1)?.totalUsd ?? '0');
  if (points.length < 2 || first === 0) return null;
  const delta = last - first;
  const up = delta >= 0;
  const shown = inUsd
    ? formatUsdFine(String(Math.abs(delta)))
    : `${Math.abs((delta / first) * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  return (
    <button
      type="button"
      onClick={() => {
        setInUsd(!inUsd);
      }}
      title={inUsd ? 'Show the change in percent' : 'Show the change in dollars'}
      className={cn(
        'rounded-full px-2 py-0.5 text-sm font-medium tabular-nums transition',
        up
          ? 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
          : 'bg-red-500/10 text-red-300 hover:bg-red-500/20',
      )}
    >
      {up ? '▲' : '▼'} {shown}
      <span className="ml-1 font-normal text-zinc-500">{range}</span>
    </button>
  );
}
