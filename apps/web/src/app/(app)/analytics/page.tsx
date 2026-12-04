'use client';

import type { CompositionResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { Suspense, useCallback, type JSX } from 'react';
import { ShareList, type SharePart } from '@/components/analytics/share-list.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, Card, Page, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { CATEGORY_LABEL, PLACE_LABEL } from '@/lib/analytics.ts';
import { formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

function coinParts(data: CompositionResponse): SharePart[] {
  const coins = data.coins.map((c) => ({
    key: c.key,
    label: (
      <span className="flex min-w-0 items-center gap-2">
        <TokenLogo url={c.logoUrl} symbol={c.symbol} load />
        <span className="truncate">{c.name}</span>
      </span>
    ),
    valueUsd: c.valueUsd,
    share: c.share,
  }));
  const others = data.others
    ? [{ key: 'others', label: `${String(data.others.count)} other coins`, ...data.others }]
    : [];
  return [...coins, ...others];
}

/** The headline figures: how concentrated the portfolio is, and how much is in dollars and in Earn. */
function Concentration({ data }: Readonly<{ data: CompositionResponse }>): JSX.Element {
  const money = useMoney();
  const top = data.coins[0];
  const stable = data.categories.find((c) => c.category === 'stablecoins');
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      <Stat
        label="Largest coin"
        value={top ? formatPercent(top.share) : '—'}
        hint={top ? `${top.name} · ${money.format(top.valueUsd)}` : 'No coins yet'}
      />
      <Stat label="Top five" value={formatPercent(data.concentration.top5)} hint="Of the total" />
      <Stat
        label="Spread"
        value={data.concentration.effectiveCoins}
        hint="As spread as this many coins of equal weight"
      />
      <Stat
        label="Stablecoins"
        value={formatPercent(stable?.share ?? '0')}
        hint={`In Earn: ${formatPercent(data.earning.share)}`}
      />
    </div>
  );
}

function Analytics(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const load = useCallback(
    () => (tenant ? api.composition(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const { data, error } = useApiData(load, cacheKey('composition', tenant?.id, walletId));
  return (
    <Page
      width="wide"
      title="Analytics"
      description="How the portfolio is made: what weighs most, which kinds of coin, where they are. Profit and loss come next."
      actions={
        <Link href={walletHref(walletId)} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Portfolio
        </Link>
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data ? (
        <>
          <Concentration data={data} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card title="Coins" description="Each coin's share of the total" className="lg:col-span-2">
              <ShareList parts={coinParts(data)} />
            </Card>
            <div className="flex min-w-0 flex-col gap-6">
              <Card title="Kinds of coin">
                <ShareList
                  parts={data.categories.map((c) => ({ key: c.category, label: CATEGORY_LABEL[c.category], ...c }))}
                />
              </Card>
              <Card title="Where">
                <ShareList parts={data.places.map((p) => ({ key: p.place, label: PLACE_LABEL[p.place], ...p }))} />
                <p className="mt-4 text-xs text-zinc-500">
                  {formatPercent(data.earning.share)} is at work in Earn (staking, delegations, lending, liquidity).
                </p>
              </Card>
            </div>
          </div>
        </>
      ) : null}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </Page>
  );
}

/** Analytics of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function AnalyticsPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Analytics />
    </Suspense>
  );
}
