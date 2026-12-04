'use client';

import type { CompositionResponse, PnlResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { Suspense, useCallback, type JSX } from 'react';
import { NetworkFees } from '@/components/analytics/network-fees.tsx';
import { PnlBars } from '@/components/analytics/pnl-bars.tsx';
import { PnlTable } from '@/components/analytics/pnl-table.tsx';
import { PART_COLORS, SegmentBar } from '@/components/analytics/segment-bar.tsx';
import { ShareList, type SharePart } from '@/components/analytics/share-list.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, Card, cn, Page, SectionTitle, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { CATEGORY_LABEL, PLACE_LABEL } from '@/lib/analytics.ts';
import { formatPercent } from '@/lib/format.ts';
import { CURRENCY_NAMES, useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePnl } from '@/lib/use-pnl.ts';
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

/**
 * The headline of the profit and loss: on what is held (value against cost), and what sales and
 * swaps realized, in the currency chosen on the total.
 */
function PnlHeadline({ data, money }: Readonly<{ data: PnlResponse; money: Money }>): JSX.Element {
  const unrealized = inCurrency(data.total.unrealized, money);
  const cost = inCurrency(data.total.cost, money);
  const value = inCurrency(data.total.value, money);
  const realized = inCurrency(data.total.realized, money);
  const pct = percentOf(unrealized, cost);
  return (
    <div>
      <p className="text-sm text-zinc-400">On the coins you hold</p>
      <p className={cn('mt-1 text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl', tone(unrealized))}>
        {signed(unrealized, money)}
      </p>
      <p className={cn('mt-1 text-sm tabular-nums', tone(unrealized))}>{signedPercent(pct)} on what they cost</p>
      <dl className="mt-5 divide-y divide-zinc-800 text-sm">
        {[
          { label: 'Value now', value: value === null ? '—' : money.formatAmount(value), className: 'text-zinc-100' },
          {
            label: 'Cost (average cost)',
            value: cost === null ? '—' : money.formatAmount(cost),
            className: 'text-zinc-100',
          },
          { label: 'Realized by sales and swaps', value: signed(realized, money), className: tone(realized) },
        ].map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-zinc-400">{row.label}</dt>
            <dd className={cn('font-medium tabular-nums', row.className)}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <ValueAgainstCost value={value} cost={cost} money={money} />
    </div>
  );
}

/**
 * What the coins cost against what they are worth, as two bars on one scale: the gap between them
 * is the profit or loss above.
 */
function ValueAgainstCost({
  value,
  cost,
  money,
}: Readonly<{ value: number | null; cost: number | null; money: Money }>): JSX.Element | null {
  if (value === null || cost === null) return null;
  const top = Math.max(value, cost, 1e-12);
  const bars = [
    { label: 'Cost', amount: cost, color: '#71717a' },
    { label: 'Value now', amount: value, color: value >= cost ? '#10b981' : '#f43f5e' },
  ];
  return (
    <div
      className="mt-6 space-y-3"
      role="img"
      aria-label={`Cost ${money.formatAmount(cost)}, value ${money.formatAmount(value)}`}
    >
      {bars.map((bar) => (
        <div key={bar.label}>
          <div className="flex justify-between text-xs">
            <span className="text-zinc-400">{bar.label}</span>
            <span className="tabular-nums text-zinc-200">{money.formatAmount(bar.amount)}</span>
          </div>
          <div className="mt-1 h-2.5 rounded-full bg-zinc-800">
            <div
              className="h-2.5 rounded-full"
              style={{ width: `${String(Math.max(1, (bar.amount / top) * 100))}%`, background: bar.color }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

const METHOD =
  'Average cost. Coins received (rewards and airdrops too) cost their value on arrival; coins held before their history cost the price of the first day the app saw them; network fees are part of the cost. Transfers between your wallets change nothing. Not a tax calculation.';

function ProfitAndLoss({
  tenantId,
  walletId,
  money,
}: Readonly<{ tenantId: string | undefined; walletId: string | undefined; money: Money }>): JSX.Element {
  const { data, error } = usePnl(tenantId, walletId);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Working out the profit and loss…</p>;
  return (
    <>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <PnlHeadline data={data} money={money} />
        </Card>
        <Card
          title="By coin"
          description={`Profit or loss on what is held, in ${CURRENCY_NAMES[money.currency]}`}
          className="lg:col-span-3"
        >
          <PnlBars coins={data.coins} money={money} />
        </Card>
      </div>
      <Card title="Every coin" description={METHOD}>
        <PnlTable coins={data.coins} money={money} walletId={walletId} />
      </Card>
    </>
  );
}

/** The headline figures of the composition: how concentrated, how much in dollars and in Earn. */
function Concentration({ data, money }: Readonly<{ data: CompositionResponse; money: Money }>): JSX.Element {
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
        label="Diversification"
        value={`${data.concentration.effectiveCoins} coins`}
        hint="Your mix counts like this many coins of the same weight"
      />
      <Stat
        label="Stablecoins"
        value={formatPercent(stable?.share ?? '0')}
        hint={`In Earn: ${formatPercent(data.earning.share)}`}
      />
    </div>
  );
}

function Composition({
  tenantId,
  walletId,
  money,
}: Readonly<{ tenantId: string | undefined; walletId: string | undefined; money: Money }>): JSX.Element {
  const load = useCallback(
    () => (tenantId ? api.composition(tenantId, { walletId }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  const { data, error } = useApiData(load, cacheKey('composition', tenantId, walletId));
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <>
      <Concentration data={data} money={money} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Coins" description="Each coin's share of the total" className="lg:col-span-2">
          <ShareList parts={coinParts(data)} />
        </Card>
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Kinds of coin">
            <SegmentBar
              label="Kinds of coin"
              segments={data.categories.map((c, i) => ({
                key: c.category,
                label: CATEGORY_LABEL[c.category],
                valueUsd: c.valueUsd,
                share: c.share,
                color: PART_COLORS[i % PART_COLORS.length] ?? PART_COLORS[0],
              }))}
            />
          </Card>
          <Card title="Where">
            <SegmentBar
              label="Where"
              segments={data.places.map((p, i) => ({
                key: p.place,
                label: PLACE_LABEL[p.place],
                valueUsd: p.valueUsd,
                share: p.share,
                color: PART_COLORS[i % PART_COLORS.length] ?? PART_COLORS[0],
              }))}
            />
            <p className="mt-4 text-xs text-zinc-500">
              {formatPercent(data.earning.share)} is at work in Earn (staking, delegations, lending, liquidity).
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}

function Analytics(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const money = useMoney();
  return (
    <Page
      width="wide"
      title="Analytics"
      description="How the portfolio is made, the profit and loss of your coins and the fees you paid."
      actions={
        <Link href={walletHref(walletId)} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Portfolio
        </Link>
      }
    >
      <section className="space-y-6">
        <SectionTitle title="Composition" />
        <Composition tenantId={tenant?.id} walletId={walletId} money={money} />
      </section>
      <section className="space-y-6 pt-2">
        <SectionTitle title="Profit and loss" />
        <ProfitAndLoss tenantId={tenant?.id} walletId={walletId} money={money} />
      </section>
      <section className="space-y-6 pt-2">
        <SectionTitle title="Network fees" />
        <NetworkFees tenantId={tenant?.id} walletId={walletId} />
      </section>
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
