'use client';

import type { JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { SwapReferralsPage } from '@/components/swap-referrals/referrals-page.tsx';

/** Who brings people to Swap: like Swap itself, only for the operator until it opens to everyone. */
export default function SwapReferralsRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <SwapReferralsPage />
    </OperatorOnly>
  );
}
