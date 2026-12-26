'use client';

import type { JSX } from 'react';
import { SwapComparisonPage } from '@/components/bots/swap-comparison.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';

/** The ways to do a swap with a deposit address, compared (`/agents/lab/swaps`). */
export default function SwapsRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <SwapComparisonPage />
    </OperatorOnly>
  );
}
