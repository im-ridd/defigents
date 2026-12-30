'use client';

import { memo, Suspense, useCallback, type JSX } from 'react';
import { News } from '@/components/news/news.tsx';
import { Coins } from '@/components/smart-money/coins.tsx';
import { Discover } from '@/components/smart-money/discover.tsx';
import { Following } from '@/components/smart-money/following.tsx';
import { Overview } from '@/components/smart-money/overview.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { smartMoneyTab, smartMoneyTabs } from '@/lib/sections.ts';
import { useSession } from '@/lib/session.tsx';
import { useAddressTab } from '@/lib/use-address-tab.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const SECTION_ORDER = smartMoneyTabs(false).map((t) => t.value);
const OPERATOR_ORDER = smartMoneyTabs(true).map((t) => t.value);

/**
 * The sections, memoised: kept mounted (hidden) once opened, they render again only when their own
 * props change, not at every switch of tab.
 */
const NewsSection = memo(News);
const OverviewSection = memo(Overview);
const FollowingSection = memo(Following);
const DiscoverSection = memo(Discover);
const CoinsSection = memo(Coins);

function SmartMoney(): JSX.Element {
  const { tenant, me } = useSession();
  const { operator } = me;
  const loadFollowed = useCallback(() => (tenant ? api.followed(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const followed = useApiData(loadFollowed, cacheKey('smart-followed', tenant?.id));
  const [tab, setTab] = useAddressTab(
    useCallback((value: string | null) => smartMoneyTab(value, operator), [operator]),
  );
  // Sections stay mounted once opened, and the others are prepared while the page is idle:
  // swiping back and forth does not rebuild them.
  const visited = useVisited(tab, operator ? OPERATOR_ORDER : SECTION_ORDER);
  const reloadFollowed = followed.reload;
  const toDiscover = useCallback(() => {
    setTab('discover');
  }, [setTab]);
  if (!tenant) return <p className="text-sm text-mute">Loading…</p>;
  if (followed.error !== undefined) return <Alert tone="error">{errorMessage(followed.error)}</Alert>;
  const count = followed.data?.wallets.length;
  if (count === undefined) return <p className="text-sm text-mute">Loading…</p>;
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  return (
    <Page
      title="Smart Money"
      width="full"
      description="Traders worth watching and what they do. Followed wallets are someone else's: they never count in your portfolio."
    >
      <SwipeSections label="Section" options={smartMoneyTabs(operator)} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'news'} visited={visited.has('news')}>
          <NewsSection tenantId={tenant.id} />
        </KeptSection>
        <KeptSection shown={tab === 'overview'} visited={visited.has('overview')}>
          <OverviewSection
            tenantId={tenant.id}
            canEdit={canEdit}
            following={count > 0}
            onFollowed={reloadFollowed}
            onTab={setTab}
          />
        </KeptSection>
        <KeptSection shown={tab === 'following'} visited={visited.has('following') && followed.data !== undefined}>
          {followed.data ? (
            <FollowingSection
              tenantId={tenant.id}
              canEdit={canEdit}
              data={followed.data}
              onChange={reloadFollowed}
              onDiscover={toDiscover}
            />
          ) : null}
        </KeptSection>
        <KeptSection shown={tab === 'discover'} visited={visited.has('discover')}>
          <DiscoverSection tenantId={tenant.id} canEdit={canEdit} onFollowed={reloadFollowed} />
        </KeptSection>
        <KeptSection shown={tab === 'coins'} visited={visited.has('coins')}>
          <CoinsSection tenantId={tenant.id} canEdit={canEdit} onFollowed={reloadFollowed} />
        </KeptSection>
      </SwipeSections>
    </Page>
  );
}

/**
 * Smart Money (ADR 0032, 0033, 0034; SM-2e, SM-2f): the overview of the market and of the followed
 * traders, the followed traders and their moves, the traders worth finding, and the coins.
 */
export default function SmartMoneyPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <SmartMoney />
    </Suspense>
  );
}
