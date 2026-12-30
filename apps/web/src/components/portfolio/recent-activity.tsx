'use client';

import type { CoinHolding } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Empty, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { activityHref } from '@/lib/wallet-scope.ts';

/** The latest transactions of the wallets in view, or only the ones moving some tokens; Activity has them all. */
export function RecentActivity({
  tenantId,
  walletId,
  limit,
  coin,
  hint,
  byDay = false,
}: Readonly<{
  tenantId: string;
  walletId: string | undefined;
  limit: number;
  /** Only the transactions moving this coin, on any network. */
  coin?: Pick<CoinHolding, 'key' | 'assetIds'>;
  hint?: string;
  byDay?: boolean;
}>): JSX.Element {
  const assetIds = coin?.assetIds.join(',');
  const load = useCallback(
    () => api.activity(tenantId, { walletId, limit, ...(assetIds === undefined ? {} : { assetIds }) }),
    [tenantId, walletId, limit, assetIds],
  );
  const recent = useApiData(load, cacheKey('activity-recent', tenantId, walletId, assetIds));
  const { data, error } = recent;
  return (
    <Section
      title="Recent activity"
      hint={hint}
      actions={
        <Link href={activityHref(walletId, coin?.key)} className="text-sm text-accent hover:text-ink">
          See all
        </Link>
      }
    >
      <RefreshError requests={[recent]} className={data ? 'mb-3' : ''} />
      {data ? <ActivityList items={data.items} showWallet={walletId === undefined} byDay={byDay} /> : null}
      {data?.syncing ? <p className="mt-3 text-xs text-mute">Older transactions are still being read.</p> : null}
      {data === undefined && error === undefined ? <Empty>Loading…</Empty> : null}
    </Section>
  );
}
