'use client';

import Link from 'next/link';
import type { JSX } from 'react';
import { Alert, Empty, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { ReferralBook } from './book.tsx';
import { OwnReferrals } from './own-referrals.tsx';

/** Who brings people to Swap gets a part of our fee: their link and figures, and the operator's book. */
export function SwapReferralsPage(): JSX.Element {
  const { data, error, reload } = useApiData(api.swapReferrals, cacheKey('swap-referrals'));
  const refresh = (): void => {
    void reload();
  };
  return (
    <Page
      title="Invite and earn"
      width="wide"
      actions={
        <Link href="/swap" className="py-1 text-sm text-accent hover:underline">
          Back to Swap
        </Link>
      }
    >
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {data ? <OwnReferrals mine={data} onChanged={refresh} /> : null}
          {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
          {!data && error === undefined ? <Empty>Loading…</Empty> : null}
        </div>
        <ReferralBook onChanged={refresh} />
      </div>
    </Page>
  );
}
