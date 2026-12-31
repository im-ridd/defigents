'use client';

import type { JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Columns, Empty, Page, WorkArea } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { ReferralBook } from './book.tsx';
import { SwapCosts } from './costs.tsx';
import { SwapFee } from './fee.tsx';
import { OwnSwaps } from './own-swaps.tsx';
import { SwapProviders } from './providers.tsx';

/**
 * All that runs Swap, for the platform's own account: the swaps we sign with their gas and limits, what we keep, who is
 * asked, who is to be paid, and what every swap cost.
 */
export function SwapOperatorPage(): JSX.Element {
  const own = useApiData(api.ownSwaps, cacheKey('own-swaps'));
  return (
    <Page title="Swap operator" width="full" back={{ href: '/swap', label: 'Swap' }}>
      <Columns
        side={
          <>
            <SwapFee />
            <ReferralBook />
            <SwapProviders />
          </>
        }
        last={<SwapCosts />}
      >
        <WorkArea>
          <RefreshError requests={[own]} />
          {own.data ? <OwnSwaps data={own.data} reload={own.reload} /> : null}
          {own.data === undefined && own.error === undefined ? <Empty>Loading…</Empty> : null}
        </WorkArea>
      </Columns>
    </Page>
  );
}
