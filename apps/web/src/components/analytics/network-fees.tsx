'use client';

import type { FeesResponse } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { DailyBars } from '@/components/daily-bars.tsx';
import { ShareList } from '@/components/analytics/share-list.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Empty, Section, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatMonth } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const count = (n: number, one: string, many: string): string =>
  `${new Intl.NumberFormat('en-US').format(n)} ${n === 1 ? one : many}`;

function FeeFigures({ data, money }: Readonly<{ data: FeesResponse; money: Money }>): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
      <Stat
        bare
        label="Paid in fees"
        value={money.format(data.totalUsd, 'fine')}
        hint={[
          count(data.transactions, 'transaction', 'transactions'),
          data.since && `since ${formatMonth(data.since)}`,
        ]
          .filter(Boolean)
          .join(' ')}
      />
      <Stat bare label="Last 30 days" value={money.format(data.last30DaysUsd, 'fine')} />
      <Stat bare label="Per transaction" value={money.format(data.averageUsd, 'fine')} hint="On average" />
      <Stat
        bare
        label="Failed transactions"
        value={money.format(data.failed.valueUsd, 'fine')}
        hint={
          data.failed.transactions === 0 ? 'None' : `${count(data.failed.transactions, 'fee', 'fees')} paid for nothing`
        }
      />
    </div>
  );
}

/**
 * The network fees the wallets paid (Fase 4b): totals, by network and per month, each fee at the
 * price of its day and shown in the currency chosen on the total, like the income in Earn.
 */
export function NetworkFees({
  tenantId,
  walletId,
}: Readonly<{ tenantId: string | undefined; walletId: string | undefined }>): JSX.Element {
  const money = useMoney();
  const load = useCallback(
    () => (tenantId ? api.fees(tenantId, { walletId }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  const fees = useApiData(load, cacheKey('fees', tenantId, walletId));
  return (
    <Section title="Network fees">
      <RefreshError requests={[fees]} className={fees.data ? 'mb-3' : ''} />
      {fees.data ? <Fees data={fees.data} money={money} /> : null}
      {fees.data === undefined && fees.error === undefined ? <Empty>Loading…</Empty> : null}
    </Section>
  );
}

function Fees({ data, money }: Readonly<{ data: FeesResponse; money: Money }>): JSX.Element {
  if (data.transactions === 0) {
    return <Empty>No network fees yet: they show once the history of your wallets is read.</Empty>;
  }
  return (
    <div className="@container space-y-8">
      <FeeFigures data={data} money={money} />
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 @3xl:grid-cols-3">
        <div className="min-w-0">
          <SubTitle hint="Each network's share of the fees">By network</SubTitle>
          <ShareList
            parts={data.networks.map((n) => ({ key: n.chainId, label: n.name, valueUsd: n.valueUsd, share: n.share }))}
          />
        </div>
        <div className="min-w-0 @3xl:col-span-2">
          <SubTitle hint="At the price of each fee's day">Per month</SubTitle>
          <DailyBars
            points={data.months.map((m) => ({ label: m.month, valueUsd: m.valueUsd }))}
            what="Fees paid"
            empty="No fees in this period."
          />
        </div>
      </div>
      <p className="max-w-3xl text-xs text-mute">
        Fees your wallets paid on chain to send transactions. Exchange trading fees are not included.
        {data.unpriced > 0
          ? ` Fees without a price on their day are left out: ${count(data.unpriced, 'transaction', 'transactions')}.`
          : ''}
      </p>
    </div>
  );
}

function SubTitle({ hint, children }: Readonly<{ hint: string; children: string }>): JSX.Element {
  return (
    <header className="mb-4">
      <h3 className="text-sm font-medium text-ink">{children}</h3>
      <p className="text-xs text-mute">{hint}</p>
    </header>
  );
}
