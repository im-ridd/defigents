'use client';

import Link from 'next/link';
import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

/**
 * On the pages the portfolio opens (analytics, activity, a coin): back to it, with the same wallet.
 * `inMenu`: the side menu has the page, so the link is only for phones.
 */
export function BackToPortfolio({ inMenu = false }: Readonly<{ inMenu?: boolean }>): JSX.Element {
  return (
    <Link
      href={walletHref(useSelectedWallet())}
      className={cn('inline-block text-sm text-sub hover:text-ink', inMenu && 'nav:hidden')}
    >
      ← Portfolio
    </Link>
  );
}
