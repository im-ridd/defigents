'use client';

import Link from 'next/link';
import type { JSX } from 'react';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

/** On the pages the portfolio opens (analytics, activity, a coin): back to it, with the same wallet. */
export function BackToPortfolio(): JSX.Element {
  return (
    <Link href={walletHref(useSelectedWallet())} className="inline-block text-sm text-sub hover:text-ink">
      ← Portfolio
    </Link>
  );
}
