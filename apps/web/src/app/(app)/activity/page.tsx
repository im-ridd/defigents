'use client';

import type { ActivityCoin, ActivityItem, SpamMode } from '@defigents/api-contract';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type JSX } from 'react';
import { usePageState } from '@/lib/preferences.ts';
import { ActivityList } from '@/components/activity-list.tsx';
import { BackToPortfolio } from '@/components/portfolio/back-to-portfolio.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Button, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { COIN_PARAM, useSelectedWallet } from '@/lib/wallet-scope.ts';

const PAGE_SIZE = 30;

interface Scope {
  readonly tenantId: string;
  readonly walletId: string | undefined;
  readonly chainId: string;
  /** The tokens of the coin picked, comma-separated; empty for every coin. */
  readonly assetIds: string;
  readonly spam: SpamMode;
  readonly includeDust: boolean;
}

function query(scope: Scope, before?: string) {
  return {
    walletId: scope.walletId,
    chainId: scope.chainId === '' ? undefined : scope.chainId,
    assetIds: scope.assetIds === '' ? undefined : scope.assetIds,
    before,
    limit: PAGE_SIZE,
    spam: scope.spam,
    includeDust: scope.includeDust ? ('true' as const) : ('false' as const),
  };
}

/** The pages of one scope; a new scope remounts it (see `key` below), which starts the list over. */
function Results({ scope }: Readonly<{ scope: Scope }>): JSX.Element {
  const { tenantId, walletId, chainId, assetIds, spam, includeDust } = scope;
  // Primitive dependencies: the parent builds a new `scope` object at every render.
  const loadFirst = useCallback(
    () => api.activity(tenantId, query({ tenantId, walletId, chainId, assetIds, spam, includeDust })),
    [tenantId, walletId, chainId, assetIds, spam, includeDust],
  );
  const first = useApiData(loadFirst, cacheKey('activity', tenantId, walletId, chainId, assetIds, spam, includeDust));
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
      <ActivityList
        items={items}
        showWallet={scope.walletId === undefined}
        byDay
        {...(chainId === '' && assetIds === '' ? {} : { empty: 'No transactions with these filters.' })}
      />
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

/** A filter of the list: one value of many, or all of them (an empty value). */
function Filter({
  label,
  all,
  options,
  value,
  onChange,
}: Readonly<{
  label: string;
  all: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}>): JSX.Element {
  return (
    <label className="flex min-w-0 items-center gap-2 text-sub max-sm:flex-1">
      {/* On phones the two filters share a line, and the value picked says what each is about. */}
      <span className="max-sm:sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="min-w-0 rounded-md border border-line bg-page px-2 py-1 text-ink max-sm:min-h-10 max-sm:w-full sm:max-w-56"
      >
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Its name and ticker, or one of them when they are the same. */
const coinLabel = ({ name, symbol }: ActivityCoin): string =>
  symbol === null || symbol.toLowerCase() === name.toLowerCase() ? name : `${name} (${symbol})`;

/**
 * A link on one coin (its page's "See all"): it becomes the filter, on every network, and leaves the
 * address, so that the filters can change from there. True until then.
 */
function useLinkedCoin(onCoin: (key: string) => void): boolean {
  const linked = useSearchParams().get(COIN_PARAM);
  useEffect(() => {
    if (linked === null) return;
    onCoin(linked);
    const query = new URLSearchParams(window.location.search);
    query.delete(COIN_PARAM);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query.size === 0 ? '' : `?${query.toString()}`}`,
    );
  }, [linked, onCoin]);
  return linked !== null;
}

/** The coins the wallets ever moved, and the one picked: kept for this tab, like the other filters. */
function useCoinFilter(tenantId: string | undefined, walletId: string | undefined) {
  const [key, setKey] = usePageState('activity-coin', '');
  const load = useCallback(
    () => (tenantId === undefined ? Promise.resolve(undefined) : api.activityCoins(tenantId, { walletId })),
    [tenantId, walletId],
  );
  const { data, error } = useApiData(load, cacheKey('activity-coins', tenantId, walletId));
  const coins = data?.coins ?? [];
  // A coin another wallet had and this one never did: every coin again.
  const picked = coins.find((c) => c.key === key || c.assetIds.includes(key));
  return { coins, picked, setKey, waiting: key !== '' && data === undefined && error === undefined };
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

  const coin = useCoinFilter(tenant?.id, walletId);
  const { setKey } = coin;
  const linked = useLinkedCoin(
    useCallback(
      (key: string) => {
        setKey(key);
        setChainId('');
      },
      [setKey, setChainId],
    ),
  );

  if (!tenant) return <p className="text-sm text-mute">Loading…</p>;
  const scope: Scope = {
    tenantId: tenant.id,
    walletId,
    chainId,
    assetIds: coin.picked?.assetIds.join(',') ?? '',
    spam: showSpam ? 'show' : 'hide',
    includeDust,
  };
  return (
    <Page
      title="Activity"
      width="wide"
      description="Every transaction of your wallets, newest first, with exactly what entered and left the wallet: rewards and staking included."
    >
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <div className="flex gap-2 max-sm:w-full sm:gap-4">
          <Filter
            label="Network"
            all="All networks"
            options={networks.map((n) => ({ value: n.chainId, label: n.name }))}
            value={chainId}
            onChange={setChainId}
          />
          <Filter
            label="Coin"
            all="All coins"
            options={coin.coins.map((c) => ({ value: c.key, label: coinLabel(c) }))}
            value={coin.picked?.key ?? ''}
            onChange={coin.setKey}
          />
        </div>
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
      {linked || coin.waiting ? (
        <p className="text-sm text-mute">Loading…</p>
      ) : (
        <Results
          key={[walletId ?? 'all', chainId, scope.assetIds, scope.spam, String(includeDust)].join('|')}
          scope={scope}
        />
      )}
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
      <div className="space-y-4 nav:space-y-0">
        <BackToPortfolio inMenu />
        <Activity />
      </div>
    </Suspense>
  );
}
