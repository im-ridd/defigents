'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { Discover } from '@/components/smart-money/discover.tsx';
import { Feed } from '@/components/smart-money/feed.tsx';
import { Following } from '@/components/smart-money/following.tsx';
import { Market } from '@/components/smart-money/market.tsx';
import { Positioning } from '@/components/smart-money/positioning.tsx';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { Alert, Button, Card, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Tab = 'discover' | 'feed' | 'positioning' | 'market' | 'following';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'discover', label: 'Discover' },
  { value: 'feed', label: 'Feed' },
  { value: 'positioning', label: 'Positioning' },
  { value: 'market', label: 'Market' },
  { value: 'following', label: 'Following' },
];

function SmartMoney(): JSX.Element {
  const { tenant } = useSession();
  const loadFollowed = useCallback(() => (tenant ? api.followed(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const followed = useApiData(loadFollowed, cacheKey('smart-followed', tenant?.id));
  // The tab lives in the address (`/smart-money?tab=feed`), as Earn's: a link opens it. Without
  // one, Discover until the workspace follows someone, then the feed (ADR 0032).
  const params = useSearchParams();
  const linked = TABS.find((t) => t.value === params.get('tab'))?.value;
  const [chosen, setChosen] = useState<Tab | undefined>(linked);
  const setTab = useCallback((next: Tab) => {
    setChosen(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
  const reloadFollowed = followed.reload;
  if (!tenant) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (followed.error !== undefined) return <Alert tone="error">{errorMessage(followed.error)}</Alert>;
  const count = followed.data?.wallets.length;
  if (count === undefined) return <p className="text-sm text-zinc-500">Loading…</p>;
  const tab: Tab = chosen ?? (count > 0 ? 'feed' : 'discover');
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  const emptyFeed = (
    <Card>
      <div className="space-y-3 text-sm text-zinc-400">
        <p>
          {count === 0
            ? 'Follow a wallet to see its moves here: trades on Hyperliquid, swaps and transfers on EVM networks.'
            : 'No moves yet. New trades show up within a few minutes; EVM moves from the day you followed the wallet.'}
        </p>
        {count === 0 ? (
          <Button
            variant="secondary"
            onClick={() => {
              setTab('discover');
            }}
          >
            Find traders to follow
          </Button>
        ) : null}
      </div>
    </Card>
  );
  return (
    <Page
      title="Smart Money"
      width="wide"
      description="Traders worth watching and what they do. Followed wallets are someone else's: they never count in your portfolio."
    >
      <SwipeSections label="Section" options={TABS} value={tab} onChange={setTab}>
        {tab === 'discover' ? <Discover tenantId={tenant.id} canEdit={canEdit} onFollowed={reloadFollowed} /> : null}
        {tab === 'feed' ? <Feed tenantId={tenant.id} empty={emptyFeed} /> : null}
        {tab === 'positioning' ? (
          <Positioning tenantId={tenant.id} canEdit={canEdit} onFollowed={reloadFollowed} />
        ) : null}
        {tab === 'market' ? <Market tenantId={tenant.id} /> : null}
        {tab === 'following' && followed.data ? (
          <Following tenantId={tenant.id} canEdit={canEdit} data={followed.data} onChange={reloadFollowed} />
        ) : null}
      </SwipeSections>
    </Page>
  );
}

/**
 * Smart Money (ADR 0032, 0033, 0034): Discover, the feed of the followed wallets' moves, the
 * positioning of the best traders, the market context, and the wallets.
 */
export default function SmartMoneyPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <SmartMoney />
    </Suspense>
  );
}
