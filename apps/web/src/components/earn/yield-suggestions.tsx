import type { SuggestionDistance, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Badge, Card, Toggle } from '@/components/ui.tsx';
import { formatAmount, formatPercent, formatUsd } from '@/lib/format.ts';

type Filter = 'all' | SuggestionDistance;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'same-network', label: 'Your networks' },
  { value: 'other-network', label: 'Other networks' },
  { value: 'similar-coin', label: 'Similar coins' },
];

/** Rate split into base and rewards when both are known ("4.1% + 1.3% rewards"). */
function rateParts(s: YieldSuggestion): string | null {
  if (s.apyReward === null || Number(s.apyReward) === 0) return null;
  return `${formatPercent(s.apyBase ?? '0')} + ${formatPercent(s.apyReward)} in reward tokens`;
}

/** What has to happen first: nothing, a bridge, or a swap to the other stablecoin. */
function stepFirst(s: YieldSuggestion): string | null {
  if (s.distance === 'other-network') return `Bridge from ${s.heldChainNames.join(', ')}`;
  if (s.distance === 'similar-coin') return `Swap ${s.symbol ?? '?'} to ${s.tokenSymbol ?? '?'}`;
  return null;
}

function heldLine(s: YieldSuggestion): string {
  const where = s.distance === 'same-network' ? ` on ${s.chainName}` : '';
  return `You hold ${formatAmount(s.heldAmount)} ${s.symbol ?? ''}${where} (${formatUsd(s.heldUsd)})`;
}

function SuggestionRow({ suggestion: s }: Readonly<{ suggestion: YieldSuggestion }>): JSX.Element {
  const parts = rateParts(s);
  const step = stepFirst(s);
  const token = s.tokenSymbol ?? s.symbol ?? '?';
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">
          {token} on {s.protocolName}
        </p>
        <p className="text-xs text-zinc-500">
          {s.chainName} · {s.poolSymbol} pool · {formatUsd(s.tvlUsd, true)} deposited
        </p>
        <p className="text-xs text-zinc-500">{heldLine(s)}</p>
        {step ? (
          <p className="mt-1">
            <Badge>{step}</Badge>
          </p>
        ) : null}
      </div>
      <div className="shrink-0 text-right">
        <p className="font-medium tabular-nums text-emerald-300">{formatPercent(s.apy)} APR</p>
        <p className="text-xs tabular-nums text-zinc-400">about {formatUsd(s.yearlyUsd)} a year</p>
        {parts ? <p className="text-xs text-zinc-500">{parts}</p> : null}
      </div>
    </li>
  );
}

/**
 * Where the coins held could earn through one mechanism (ADR 0020): on their networks, on other
 * networks, or as a similar stablecoin. Information, not advice.
 */
export function YieldSuggestions({
  suggestions,
}: Readonly<{ suggestions: readonly YieldSuggestion[] }>): JSX.Element | null {
  const [filter, setFilter] = useState<Filter>('all');
  if (suggestions.length === 0) return null;
  const present = new Set(suggestions.map((s) => s.distance));
  const options = FILTERS.filter((f) => f.value === 'all' || present.has(f.value));
  const shown = filter === 'all' ? suggestions : suggestions.filter((s) => s.distance === filter);
  return (
    <Card
      title="Ideas for the coins you hold"
      description="Large pools of well-known protocols. Information, not advice: rates change every day, bridges and swaps cost fees, and every protocol has its own risks."
      actions={
        options.length > 2 ? (
          <Toggle label="Where" options={options} value={filter} onChange={setFilter} className="overflow-x-auto" />
        ) : null
      }
      className="mt-6"
    >
      {shown.length === 0 ? <p className="text-sm text-zinc-500">Nothing of this kind.</p> : null}
      <ul className="text-sm">
        {shown.map((s) => (
          <SuggestionRow key={`${s.coinKey}|${s.chainId}|${s.assetId}|${s.protocol}|${s.poolSymbol}`} suggestion={s} />
        ))}
      </ul>
    </Card>
  );
}
