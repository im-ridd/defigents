'use client';

import type { JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Empty, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { OwnReferrals } from './own-referrals.tsx';

/** Who brings people to Swap gets a part of our fee: their link, and what it brought. */
export function SwapReferralsPage(): JSX.Element {
  const mine = useApiData(api.swapReferrals, cacheKey('swap-referrals'));
  return (
    <Page title="Invite and earn" width="full" back={{ href: '/swap', label: 'Swap' }}>
      <RefreshError requests={[mine]} />
      {mine.data ? <OwnReferrals mine={mine.data} onChanged={() => void mine.reload()} /> : null}
      {mine.data === undefined && mine.error === undefined ? <Empty>Loading…</Empty> : null}
    </Page>
  );
}
