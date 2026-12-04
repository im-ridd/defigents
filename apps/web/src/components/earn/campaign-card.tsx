import type { IncentiveCampaign, ProtocolTier } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { CardLogo } from '@/components/earn/card-logo.tsx';
import { ExternalIcon } from '@/components/earn/idea-card.tsx';
import { Badge, cn } from '@/components/ui.tsx';
import { formatDate, formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

const TIERS: Readonly<Record<ProtocolTier, { label: string; tone: 'good' | 'neutral' | 'warn'; edge: string }>> = {
  'blue-chip': { label: 'Blue chip', tone: 'good', edge: 'border-l-emerald-400/70' },
  established: { label: 'Established', tone: 'neutral', edge: 'border-l-zinc-500' },
  emerging: { label: 'Emerging', tone: 'warn', edge: 'border-l-amber-400/80' },
};

const DAY_MS = 86_400_000;

/** "ends in 5 days", "ends tomorrow", or the date when far. */
function endsLine(endsAt: string | null, now: number): string {
  if (endsAt === null) return 'no end date';
  const days = Math.ceil((Date.parse(endsAt) - now) / DAY_MS);
  if (days <= 1) return 'ends within a day';
  return days <= 14 ? `ends in ${String(days)} days` : `until ${formatDate(endsAt)}`;
}

/**
 * An incentive campaign (block 3h), closed: protocol, token and network, the reward rate and when it
 * ends. Opened: the campaign as the provider names it, the pool's own rate, the reward tokens, the
 * deposits, the cautions and where to deposit.
 */
export function CampaignCard({
  campaign: c,
  now,
}: Readonly<{ campaign: IncentiveCampaign; now: number }>): JSX.Element {
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const tier = TIERS[c.tier];
  return (
    <article
      className={cn(
        'relative isolate overflow-hidden rounded-xl border border-l-2 border-zinc-800 bg-zinc-950/50',
        tier.edge,
      )}
    >
      <CardLogo url={c.logoUrl} />
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="block w-full rounded-xl p-3 text-left hover:bg-zinc-900/60"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block truncate font-semibold text-zinc-50">{c.protocolName}</span>
            <span className="block truncate text-xs text-zinc-400">
              {c.tokenSymbol} · {c.chainName}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-lg leading-6 font-semibold tabular-nums text-emerald-300">
              +{formatPercent(c.apr)}
            </span>
            <span className="block text-[11px] text-zinc-500">{endsLine(c.endsAt, now)}</span>
          </span>
        </span>
        <span className="mt-2 flex items-center gap-2 text-[11px]">
          <Badge tone={c.trusted ? 'good' : tier.tone}>{c.trusted ? 'Trusted by you' : tier.label}</Badge>
          <span className="text-zinc-500">in {c.rewardSymbols.join(', ')}</span>
          {c.warnings.length > 0 ? <span className="text-amber-300/90">⚠ {c.warnings.length}</span> : null}
          <span className="ml-auto text-zinc-500">{open ? 'Less' : 'Details'}</span>
        </span>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-zinc-800 px-3 py-3 text-xs">
          <p className="text-zinc-300">{c.name}</p>
          <p className="text-zinc-400">
            {c.nativeApr === null ? '' : `The pool's own rate: ${formatPercent(c.nativeApr)}. `}
            {money.format(c.tvlUsd, 'compact')} deposited.
          </p>
          {c.warnings.length > 0 ? (
            <ul className="space-y-1 text-amber-200/90">
              {c.warnings.map((w) => (
                <li key={w}>⚠ {w}</li>
              ))}
            </ul>
          ) : null}
          {c.url ? (
            <a
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-emerald-300 hover:text-emerald-200"
            >
              Open the campaign <ExternalIcon />
            </a>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
