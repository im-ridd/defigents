'use client';

import type { ActivityItem, SpamMode } from '@defigents/api-contract';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { usePageState } from '@/lib/preferences.ts';
import { ActivityList } from '@/components/activity-list.tsx';
import { PortfolioTabs } from '@/components/portfolio/portfolio-tabs.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Button, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

const PAGE_SIZE = 30;

interface Scope {
  readonly tenantId: string;
  readonly walletId: string | undefined;
  readonly chainId: string;
  readonly spam: SpamMode;
  readonly includeDust: boolean;
}

function query(scope: Scope, before?: string) {
  return {
    walletId: scope.walletId,
    chainId: scope.chainId === '' ? undefined : scope.chainId,
    before,
    limit: PAGE_SIZE,
    spam: scope.spam,
    includeDust: scope.includeDust ? ('true' as const) : ('false' as const),
  };
}

/** The pages of one scope; a new scope remounts it (see `key` below), which starts the list over. */
function Results({ scope }: Readonly<{ scope: Scope }>): JSX.Element {
  const { tenantId, walletId, chainId, spam, includeDust } = scope;
  // Primitive dependencies: the parent builds a new `scope` object at every render.
  const loadFirst = useCallback(
    () => api.activity(tenantId, query({ tenantId, walletId, chainId, spam, includeDust })),
    [tenantId, walletId, chainId, spam, includeDust],
  );
  const first = useApiData(loadFirst, cacheKey('activity', tenantId, walletId, chainId, spam, includeDust));
  const [older, setOlder] = useState<{ items: ActivityItem[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!first.data) {
    return first.error === undefined ? (
      <p className="text-sm text-mute">Loading…</p>
    ) : (
      <RefreshError requests={[first]} />
    );
  }
  const items = [...first.data.items, ...(older?.items ?? [])];
  const next = older ? older.next : first.data.next;

  const loadOlder = (): void => {
    if (!next) return;
    setBusy(true);
    setError(null);
    api
      .activity(scope.tenantId, query(scope, next))
      .then((page) => {
        setOlder({ items: [...(older?.items ?? []), ...page.items], next: page.next });
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <div>
      <RefreshError requests={[first]} className="mb-3" />
      <ActivityList items={items} showWallet={scope.walletId === undefined} byDay />
      {error ? (
        <div className="mt-4">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
      {next ? (
        <Button variant="secondary" className="mt-4" busy={busy} onClick={loadOlder}>
          Load older
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Under the list, like the hidden tokens under the home list: transactions from others that
 * brought only spam in (scam airdrops, fake tokens) join the list or leave it.
 */
function SpamToggle({ shown, onToggle }: Readonly<{ shown: boolean; onToggle: () => void }>): JSX.Element {
  return (
    <button type="button" onClick={onToggle} className="text-left text-sm text-mute hover:text-ink">
      {shown
        ? 'Hide spam'
        : 'Show spam: transactions from others that brought only fake or unpriced tokens. Never interact with them.'}
    </button>
  );
}

function Activity(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  // Kept for this tab: coming back to the page finds the same filters.
  const [chainId, setChainId] = usePageState('activity-network', '');
  const [includeDust, setIncludeDust] = usePageState('activity-dust', false);
  const [showSpam, setShowSpam] = usePageState('activity-spam', false);
  // Every network with transactions of the wallets in view, not only those of the pages read.
  const loadNetworks = useCallback(
    () => (tenant ? api.activityNetworks(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const networks = useApiData(loadNetworks, cacheKey('activity-networks', tenant?.id, walletId)).data?.networks ?? [];

  if (!tenant) return <p className="text-sm text-mute">Loading…</p>;
  const scope: Scope = { tenantId: tenant.id, walletId, chainId, spam: showSpam ? 'show' : 'hide', includeDust };
  return (
    <Page
      title="Activity"
      width="wide"
      description="Every transaction of your wallets, newest first, with exactly what entered and left the wallet: rewards and staking included."
    >
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2 text-sub">
          Network
          <select
            value={chainId}
            onChange={(event) => {
              setChainId(event.target.value);
            }}
            className="rounded-md border border-line bg-page px-2 py-1 text-ink"
          >
            <option value="">All networks</option>
            {networks.map((n) => (
              <option key={n.chainId} value={n.chainId}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sub">
          <input
            type="checkbox"
            checked={includeDust}
            onChange={(event) => {
              setIncludeDust(event.target.checked);
            }}
            className="size-4 accent-accent"
          />
          Show micro-transactions (under $0.05)
        </label>
      </div>
      <Results key={`${walletId ?? 'all'}|${chainId}|${scope.spam}|${String(includeDust)}`} scope={scope} />
      <SpamToggle
        shown={showSpam}
        onToggle={() => {
          setShowSpam(!showSpam);
        }}
      />
    </Page>
  );
}

/** Transaction history of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function ActivityPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <PortfolioTabs tab="activity">
        <Activity />
      </PortfolioTabs>
    </Suspense>
  );
}
