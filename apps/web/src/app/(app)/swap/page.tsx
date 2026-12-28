'use client';

import type { JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { DepositSwapPage } from '@/components/swap/swap-page.tsx';

/** Swaps with a deposit address (ADR 0056): only the operator until they open to everyone. */
export default function SwapRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <DepositSwapPage />
    </OperatorOnly>
  );
}
