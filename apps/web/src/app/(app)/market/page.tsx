'use client';

import { memo, Suspense, useCallback, type JSX } from 'react';
import { Today } from '@/components/market/today.tsx';
import { News } from '@/components/news/news.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Coins } from '@/components/smart-money/coins.tsx';
import { Discover } from '@/components/smart-money/discover.tsx';
import { Following } from '@/components/smart-money/following.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Empty, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { marketTab, marketTabs } from '@/lib/sections.ts';
import { useSession } from '@/lib/session.tsx';
import { useAddressTab } from '@/lib/use-address-tab.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const SECTION_ORDER = marketTabs(false).map((t) => t.value);
const OPERATOR_ORDER = marketTabs(true).map((t) => t.value);

/**
 * The sections, memoised: kept mounted (hidden) once opened, they render again only when their own
 * props change, not at every switch of tab.
 */
const NewsSection = memo(News);
const TodaySection = memo(Today);
const FollowingSection = memo(Following);
const DiscoverSection = memo(Discover);
const CoinsSection = memo(Coins);

function Market(): JSX.Element {
  const { tenant, me } = useSession();
  const { operator } = me;
  const loadFollowed = useCallback(() => (tenant ? api.followed(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const followed = useApiData(loadFollowed, cacheKey('smart-followed', tenant?.id));
  const [tab, setTab] = useAddressTab(useCallback((value: string | null) => marketTab(value, operator), [operator]));
  // Sections stay mounted once opened, and the others are prepared while the page is idle:
  // swiping back and forth does not rebuild them.
  const visited = useVisited(tab, operator ? OPERATOR_ORDER : SECTION_ORDER);
  const onFollowed = followed.reload;
  const toDiscover = useCallback(() => {
    setTab('discover');
  }, [setTab]);
  if (!tenant) return <Empty>Loading…</Empty>;
  const shared = { tenantId: tenant.id, canEdit: tenant.role === 'owner' || tenant.role === 'admin', onFollowed };
  return (
    <Page title="Market" width="full">
      <SwipeSections label="Section" options={marketTabs(operator)} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'news'} visited={visited.has('news')}>
          <NewsSection {...shared} />
        </KeptSection>
        <KeptSection shown={tab === 'overview'} visited={visited.has('overview')}>
          <TodaySection {...shared} />
        </KeptSection>
        <KeptSection shown={tab === 'coins'} visited={visited.has('coins')}>
          <CoinsSection {...shared} />
        </KeptSection>
        <KeptSection shown={tab === 'following'} visited={visited.has('following')}>
          <RefreshError requests={[followed]} className="mb-4" />
          {followed.data ? (
            <FollowingSection
              tenantId={tenant.id}
              canEdit={shared.canEdit}
              data={followed.data}
              onChange={onFollowed}
              onDiscover={toDiscover}
            />
          ) : null}
          {followed.data === undefined && followed.error === undefined ? <Empty>Loading…</Empty> : null}
        </KeptSection>
        <KeptSection shown={tab === 'discover'} visited={visited.has('discover')}>
          <DiscoverSection {...shared} />
        </KeptSection>
      </SwipeSections>
    </Page>
  );
}

/**
 * Market, called Smart Money until December 2026 (ADR 0032, 0033, 0034, 0066): the day of the market
 * with its news, the coins, the followed traders and their moves, and the traders to find.
 */
export default function MarketPage(): JSX.Element {
  return (
    <Suspense fallback={<Empty>Loading…</Empty>}>
      <Market />
    </Suspense>
  );
}
