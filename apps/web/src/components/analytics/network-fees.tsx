'use client';

import type { FeesResponse } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { DailyBars } from '@/components/daily-bars.tsx';
import { ShareList } from '@/components/analytics/share-list.tsx';
import { Alert, Card, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatMonth } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const count = (n: number, one: string, many: string): string =>
  `${new Intl.NumberFormat('en-US').format(n)} ${n === 1 ? one : many}`;

function FeeFigures({ data, money }: Readonly<{ data: FeesResponse; money: Money }>): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      <Stat
        label="Paid in fees"
        value={money.format(data.totalUsd, 'fine')}
        hint={[
          count(data.transactions, 'transaction', 'transactions'),
          data.since && `since ${formatMonth(data.since)}`,
        ]
          .filter(Boolean)
          .join(' ')}
      />
      <Stat label="Last 30 days" value={money.format(data.last30DaysUsd, 'fine')} />
      <Stat label="Per transaction" value={money.format(data.averageUsd, 'fine')} hint="On average" />
      <Stat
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
  const { data, error } = useApiData(load, cacheKey('fees', tenantId, walletId));
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (data.transactions === 0) {
    return (
      <p className="text-sm text-zinc-500">No network fees yet: they show once the history of your wallets is read.</p>
    );
  }
  return (
    <>
      <FeeFigures data={data} money={money} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="By network" description="Each network's share of the fees">
          <ShareList
            parts={data.networks.map((n) => ({ key: n.chainId, label: n.name, valueUsd: n.valueUsd, share: n.share }))}
          />
        </Card>
        <Card title="Per month" description="At the price of each fee's day" className="lg:col-span-2">
          <DailyBars
            points={data.months.map((m) => ({ label: m.month, valueUsd: m.valueUsd }))}
            what="Fees paid"
            empty="No fees in this period."
          />
        </Card>
      </div>
      <p className="text-xs text-zinc-500">
        Fees your wallets paid on chain to send transactions. Exchange trading fees are not included.
        {data.unpriced > 0
          ? ` Fees without a price on their day are left out: ${count(data.unpriced, 'transaction', 'transactions')}.`
          : ''}
      </p>
    </>
  );
}
