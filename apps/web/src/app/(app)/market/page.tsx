'use client';

import { memo, Suspense, useCallback, type JSX } from 'react';
import { Today } from '@/components/market/today.tsx';
import { News } from '@/components/news/news.tsx';
import { Coins } from '@/components/smart-money/coins.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Empty, Page } from '@/components/ui.tsx';
import { marketTab, marketTabs } from '@/lib/sections.ts';
import { useSession } from '@/lib/session.tsx';
import { useAddressTab } from '@/lib/use-address-tab.ts';

const SECTION_ORDER = marketTabs(false).map((t) => t.value);
const OPERATOR_ORDER = marketTabs(true).map((t) => t.value);

/**
 * The sections, memoised: kept mounted (hidden) once opened, they render again only when their own
 * props change, not at every switch of tab.
 */
const NewsSection = memo(News);
const TodaySection = memo(Today);
const CoinsSection = memo(Coins);

function Market(): JSX.Element {
  const { tenant, me } = useSession();
  const { operator } = me;
  const [tab, setTab] = useAddressTab(useCallback((value: string | null) => marketTab(value, operator), [operator]));
  // Sections stay mounted once opened, and the others are prepared while the page is idle:
  // swiping back and forth does not rebuild them.
  const visited = useVisited(tab, operator ? OPERATOR_ORDER : SECTION_ORDER);
  if (!tenant) return <Empty>Loading…</Empty>;
  return (
    <Page title="Market" width="full">
      <SwipeSections label="Section" options={marketTabs(operator)} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'news'} visited={visited.has('news')}>
          <NewsSection tenantId={tenant.id} />
        </KeptSection>
        <KeptSection shown={tab === 'overview'} visited={visited.has('overview')}>
          <TodaySection tenantId={tenant.id} />
        </KeptSection>
        <KeptSection shown={tab === 'coins'} visited={visited.has('coins')}>
          <CoinsSection tenantId={tenant.id} />
        </KeptSection>
      </SwipeSections>
    </Page>
  );
}

/**
 * Market, called Smart Money until December 2026 (ADR 0032, 0033, 0034, 0066): the day of the market
 * with its news, and the coins. Single traders are not shown any more (December 2026): only how the
 * best ones are placed together.
 */
export default function MarketPage(): JSX.Element {
  return (
    <Suspense fallback={<Empty>Loading…</Empty>}>
      <Market />
    </Suspense>
  );
}
