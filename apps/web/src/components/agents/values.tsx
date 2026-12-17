'use client';

import type { PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { dayChangeUsd } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import type { Money } from '@/lib/money.tsx';
import { useMoney } from '@/lib/money.tsx';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { withVenues } from '@/lib/wallet-value.ts';

/** The portfolio of the wallets of Agents only (Agents 1b): kept apart from the total of the home. */
export function useAgentsPortfolio(tenantId: string | undefined): ApiData<PortfolioResponse | undefined> {
  const load = useCallback(
    () =>
      tenantId ? api.portfolio(tenantId, { group: 'agents', includeHidden: 'false' }) : Promise.resolve(undefined),
    [tenantId],
  );
  return useApiData(load, cacheKey('portfolio', tenantId, 'agents', false));
}

/**
 * The change of the last 24 hours from price moves, up in green and down in red; nothing without
 * one. Its share is of the whole value, venue accounts included (3-10f).
 */
export function DayChange({
  portfolio,
  money,
}: Readonly<{ portfolio: PortfolioResponse; money: Money }>): JSX.Element | null {
  const change = money.dayChange(withVenues(portfolio), dayChangeUsd(portfolio.coins));
  if (change === null) return null;
  const pct = Math.round(change.pct * 100) / 100;
  const up = pct >= 0;
  return (
    <span className={cn('tabular-nums', up ? 'text-emerald-300' : 'text-red-300')}>
      {up ? '▲' : '▼'} {money.formatAmount(Math.abs(change.amount), 'fine')} (
      {Math.abs(pct).toLocaleString('en-US', { maximumFractionDigits: 2 })}%)
      <span className="ml-1 text-zinc-500">24h</span>
    </span>
  );
}

/**
 * The Agents tile of the home (Agents 1b): the value of the managed wallets and its change of the
 * day, outside the total of the portfolio. A click opens Agents.
 */
export function AgentsTile({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const { data } = useAgentsPortfolio(tenantId);
  const money = useMoney(data);
  return (
    <Link
      href="/agents"
      className="block rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 sm:p-5"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-sm text-zinc-400">Agents</span>
        <span className="text-xs text-zinc-500">Not in the total</span>
      </span>
      <span className="mt-1 block text-2xl font-semibold tracking-tight text-zinc-50 tabular-nums">
        {data ? money.format(withVenues(data)) : '…'}
      </span>
      <span className="mt-1 flex min-h-5 items-center justify-between gap-3">
        <span className="text-sm">{data ? <DayChange portfolio={data} money={money} /> : null}</span>
        <span className="text-sm text-emerald-400">Open →</span>
      </span>
    </Link>
  );
}
