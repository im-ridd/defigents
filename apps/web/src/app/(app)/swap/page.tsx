import type { JSX } from 'react';
import { DepositSwapPage } from '@/components/swap/swap-page.tsx';

/** Swaps with a deposit address (ADR 0056). */
export default function SwapRoute(): JSX.Element {
  return <DepositSwapPage />;
}
