'use client';

import { useRouter } from 'next/navigation';
import type { JSX, ReactNode } from 'react';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { PORTFOLIO_PAGES, PORTFOLIO_TABS, type PortfolioTab } from '@/lib/sections.ts';
import { sectionHref, useSelectedWallet } from '@/lib/wallet-scope.ts';

/**
 * The tabs of the Portfolio on phones, as in the other sections: here each one is a page of its own.
 * Beside the side menu, which has them, only the content is left.
 */
export function PortfolioTabs({ tab, children }: Readonly<{ tab: PortfolioTab; children: ReactNode }>): JSX.Element {
  const router = useRouter();
  const walletId = useSelectedWallet();
  return (
    <SwipeSections
      label="Portfolio"
      options={PORTFOLIO_TABS}
      value={tab}
      onChange={(next) => {
        router.push(sectionHref(walletId, PORTFOLIO_PAGES[next]));
      }}
    >
      <div className="pt-5 nav:pt-0">{children}</div>
    </SwipeSections>
  );
}
