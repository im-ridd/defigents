'use client';

import type { JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { SwapCostsPage } from '@/components/swap-costs/costs-page.tsx';

/** What the swaps signed by us cost, for the operator. */
export default function SwapCostsRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <SwapCostsPage />
    </OperatorOnly>
  );
}
