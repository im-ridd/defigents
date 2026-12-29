'use client';

import { useSearchParams } from 'next/navigation';
import { memo, Suspense, useCallback, useState, type JSX } from 'react';
import { News } from '@/components/news/news.tsx';
import { Coins } from '@/components/smart-money/coins.tsx';
import { Discover } from '@/components/smart-money/discover.tsx';
import { Following } from '@/components/smart-money/following.tsx';
import { Overview } from '@/components/smart-money/overview.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Tab = 'news' | 'overview' | 'following' | 'discover' | 'coins';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'following', label: 'Following' },
  { value: 'discover', label: 'Discover' },
  { value: 'coins', label: 'Coins' },
];

/** The news (ADR 0066) open the page of the operator, who tries them before everyone else. */
const OPERATOR_TABS: typeof TABS = [{ value: 'news', label: 'News' }, ...TABS];

const SECTION_ORDER: readonly Tab[] = TABS.map((t) => t.value);
const OPERATOR_ORDER: readonly Tab[] = OPERATOR_TABS.map((t) => t.value);

/** Tabs of earlier versions, so an old link still opens where its content went. */
const FORMER_TABS: Readonly<Record<string, Tab>> = {
  market: 'overview',
  positioning: 'coins',
  feed: 'following',
  traders: 'following',
};

/**
 * The sections, memoised: kept mounted (hidden) once opened, they render again only when their own
 * props change, not at every switch of tab.
 */
const NewsSection = memo(News);
const OverviewSection = memo(Overview);
const FollowingSection = memo(Following);
const DiscoverSection = memo(Discover);
const CoinsSection = memo(Coins);

function linkedTab(value: string | null, tabs: typeof TABS): Tab | undefined {
  if (value === null) return undefined;
  return tabs.find((t) => t.value === value)?.value ?? FORMER_TABS[value];
}

function SmartMoney(): JSX.Element {
  const { tenant, me } = useSession();
  const tabs = me.operator ? OPERATOR_TABS : TABS;
  const loadFollowed = useCallback(() => (tenant ? api.followed(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const followed = useApiData(loadFollowed, cacheKey('smart-followed', tenant?.id));
  // The tab lives in the address (`/smart-money?tab=feed`), as Earn's: a link opens it. Without
  // one, the first (the overview, SM-2e).
  const params = useSearchParams();
  const [tab, setChosen] = useState<Tab>(linkedTab(params.get('tab'), tabs) ?? (me.operator ? 'news' : 'overview'));
  const setTab = useCallback((next: Tab) => {
    setChosen(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
  // Sections stay mounted once opened, and the others are prepared while the page is idle:
  // swiping back and forth does not rebuild them.
  const visited = useVisited(tab, me.operator ? OPERATOR_ORDER : SECTION_ORDER);
  const reloadFollowed = followed.reload;
  const toDiscover = useCallback(() => {
    setTab('discover');
  }, [setTab]);
  if (!tenant) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (followed.error !== undefined) return <Alert tone="error">{errorMessage(followed.error)}</Alert>;
  const count = followed.data?.wallets.length;
  if (count === undefined) return <p className="text-sm text-zinc-500">Loading…</p>;
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  return (
    <Page
      title="Smart Money"
      width="wide"
      description="Traders worth watching and what they do. Followed wallets are someone else's: they never count in your portfolio."
    >
      <SwipeSections label="Section" options={tabs} value={tab} onChange={setTab}>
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
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <SmartMoney />
    </Suspense>
  );
}
