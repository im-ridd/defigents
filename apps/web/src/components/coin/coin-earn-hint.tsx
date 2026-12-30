'use client';

import type { CoinHolding } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { bestApy } from '@/lib/earn-view.ts';
import { formatPercent, plural } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { earnHref } from '@/lib/wallet-scope.ts';

/**
 * A small hint, not a section: what the coin could earn at best, and a link to the Earn tab with
 * every idea (the same request and cache as the Earn page; a failure just leaves the hint out).
 */
export function CoinEarnHint({
  tenantId,
  walletId,
  coin,
}: Readonly<{ tenantId: string; walletId: string | undefined; coin: CoinHolding }>): JSX.Element | null {
  const load = useCallback(() => api.yieldSuggestions(tenantId, { walletId }), [tenantId, walletId]);
  const { data } = useApiData(load, cacheKey('yield-suggestions', tenantId, walletId));
  const money = useMoney();
  const ideas = (data?.suggestions ?? []).filter((s) => s.coinKey === coin.key);
  // The API sends the ideas paying the most in a year first.
  const best = ideas[0];
  if (!best) return null;
  return (
    <Link
      href={earnHref('ideas', walletId)}
      className="flex items-center justify-between gap-3 rounded-2xl bg-panel px-4 py-3.5 text-sm transition hover:bg-raised"
    >
      <span className="min-w-0">
        <span className="font-medium text-ink">
          Your {coin.symbol ?? 'coin'} could earn up to {formatPercent(bestApy(ideas))} APR
        </span>
        <span className="mt-0.5 block text-xs text-sub">
          {best.protocolName}: about {money.format(best.yearlyUsd)} a year · {plural(ideas.length, 'idea')}
        </span>
      </span>
      <span className="shrink-0 font-medium text-accent">See ideas ›</span>
    </Link>
  );
}
