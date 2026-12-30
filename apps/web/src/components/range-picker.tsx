'use client';

import type { HistoryRange } from '@defigents/api-contract';
import type { JSX } from 'react';
import { cn, Toggle } from '@/components/ui.tsx';
import { formatUsdFine } from '@/lib/format.ts';
import { useChoicePreference, useFlagPreference } from '@/lib/preferences.ts';

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: '1d', label: '1D' },
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: '1Y' },
  { value: 'all', label: 'All' },
];

const RANGE_VALUES: readonly HistoryRange[] = RANGES.map((r) => r.value);

/**
 * The period chosen for a kind of chart (the portfolio, the coins, Earn), remembered on this
 * device: the next visit opens on it. A month until one is chosen.
 */
export function useRangePreference(chart: 'portfolio' | 'coin' | 'earn'): [HistoryRange, (r: HistoryRange) => void] {
  return useChoicePreference<HistoryRange>(`range-${chart}`, RANGE_VALUES, '30d');
}

/** The period goes under its chart: as wide as it on phones, at its start on computers. */
export const UNDER_CHART = 'mt-3 max-sm:w-full max-sm:justify-between sm:w-fit';

/** Period of a chart: the same ranges everywhere. */
export function RangePicker({
  value,
  onChange,
  className,
}: Readonly<{ value: HistoryRange; onChange: (r: HistoryRange) => void; className?: string }>): JSX.Element {
  return (
    <Toggle
      label="Period"
      options={RANGES}
      value={value}
      onChange={onChange}
      {...(className === undefined ? {} : { className })}
    />
  );
}

const inDollars = (amount: number): string => formatUsdFine(String(amount));

/**
 * Change over the range: in percent, or as an amount after a click (the choice is remembered on
 * this device). The points are in dollars unless `format` writes another currency (`unit` names
 * it). Display only: the exact values are in the header and the table.
 */
export function Change({
  points,
  range,
  format = inDollars,
  unit = 'dollars',
}: Readonly<{
  points: readonly { value: string }[];
  range: HistoryRange;
  format?: (amount: number) => string;
  unit?: string;
}>): JSX.Element | null {
  const [inUsd, setInUsd] = useFlagPreference('change-in-usd', false);
  const first = Number(points[0]?.value ?? '0');
  const last = Number(points.at(-1)?.value ?? '0');
  if (points.length < 2 || first === 0) return null;
  const delta = last - first;
  const up = delta >= 0;
  const shown = inUsd
    ? format(Math.abs(delta))
    : `${Math.abs((delta / first) * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  return (
    <button
      type="button"
      onClick={() => {
        setInUsd(!inUsd);
      }}
      title={inUsd ? 'Show the change in percent' : `Show the change in ${unit}`}
      className={cn(
        'rounded-full px-2 py-0.5 text-sm font-medium tabular-nums transition',
        up ? 'bg-gain/10 text-gain hover:bg-gain/20' : 'bg-loss/10 text-loss hover:bg-loss/20',
      )}
    >
      {up ? '▲' : '▼'} {shown}
      <span className="ml-1 font-normal text-mute">{range}</span>
    </button>
  );
}
