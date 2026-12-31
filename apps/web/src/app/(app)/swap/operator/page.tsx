'use client';

import type { JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { SwapOperatorPage } from '@/components/swap-operator/operator-page.tsx';

/** All that runs Swap, for the platform's own account. */
export default function SwapOperatorRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <SwapOperatorPage />
    </OperatorOnly>
  );
}
