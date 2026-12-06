'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { Coins } from '@/components/smart-money/coins.tsx';
import { Feed } from '@/components/smart-money/feed.tsx';
import { Overview } from '@/components/smart-money/overview.tsx';
import { Traders } from '@/components/smart-money/traders.tsx';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { Alert, Button, Card, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Tab = 'overview' | 'feed' | 'coins' | 'traders';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'feed', label: 'Feed' },
  { value: 'coins', label: 'Coins' },
  { value: 'traders', label: 'Traders' },
];

/** The tabs before SM-2e, so an old link still opens where its content went. */
const FORMER_TABS: Readonly<Record<string, Tab>> = {
  market: 'overview',
  positioning: 'coins',
  discover: 'traders',
  following: 'traders',
};

function linkedTab(value: string | null): Tab | undefined {
  if (value === null) return undefined;
  return TABS.find((t) => t.value === value)?.value ?? FORMER_TABS[value];
}

function SmartMoney(): JSX.Element {
  const { tenant } = useSession();
  const loadFollowed = useCallback(() => (tenant ? api.followed(tenant.id) : Promise.resolve(undefined)), [tenant]);
  const followed = useApiData(loadFollowed, cacheKey('smart-followed', tenant?.id));
  // The tab lives in the address (`/smart-money?tab=feed`), as Earn's: a link opens it. Without
  // one, the overview (SM-2e).
  const params = useSearchParams();
  const [tab, setChosen] = useState<Tab>(linkedTab(params.get('tab')) ?? 'overview');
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
              setTab('traders');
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
        {tab === 'overview' ? (
          <Overview
            tenantId={tenant.id}
            canEdit={canEdit}
            following={count > 0}
            onFollowed={reloadFollowed}
            onTab={setTab}
          />
        ) : null}
        {tab === 'feed' ? <Feed tenantId={tenant.id} empty={emptyFeed} /> : null}
        {tab === 'coins' ? <Coins tenantId={tenant.id} canEdit={canEdit} onFollowed={reloadFollowed} /> : null}
        {tab === 'traders' && followed.data ? (
          <Traders tenantId={tenant.id} canEdit={canEdit} data={followed.data} onChange={reloadFollowed} />
        ) : null}
      </SwipeSections>
    </Page>
  );
}

/**
 * Smart Money (ADR 0032, 0033, 0034; SM-2e): the overview of the market and of the followed
 * traders, the feed of their moves, the coins, and the traders to follow or followed.
 */
export default function SmartMoneyPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <SmartMoney />
    </Suspense>
  );
}
