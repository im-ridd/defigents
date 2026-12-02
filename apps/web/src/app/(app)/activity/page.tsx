'use client';

import type { ActivityItem } from '@defigents/api-contract';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { Alert, Button, Card, Page } from '@/components/ui.tsx';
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
  readonly includeSpam: boolean;
  readonly includeDust: boolean;
}

function query(scope: Scope, before?: string) {
  return {
    walletId: scope.walletId,
    chainId: scope.chainId === '' ? undefined : scope.chainId,
    before,
    limit: PAGE_SIZE,
    includeSpam: scope.includeSpam ? ('true' as const) : ('false' as const),
    includeDust: scope.includeDust ? ('true' as const) : ('false' as const),
  };
}

/** The pages of one scope; a new scope remounts it (see `key` below), which starts the list over. */
function Results({
  scope,
  onChains,
}: Readonly<{ scope: Scope; onChains: (chains: readonly ActivityItem[]) => void }>): JSX.Element {
  const { tenantId, walletId, chainId, includeSpam, includeDust } = scope;
  // Primitive dependencies: the parent builds a new `scope` object at every render.
  const loadFirst = useCallback(
    () => api.activity(tenantId, query({ tenantId, walletId, chainId, includeSpam, includeDust })),
    [tenantId, walletId, chainId, includeSpam, includeDust],
  );
  const first = useApiData(loadFirst, cacheKey('activity', tenantId, walletId, chainId, includeSpam, includeDust));
  const [older, setOlder] = useState<{ items: ActivityItem[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (first.error !== undefined) return <Alert tone="error">{errorMessage(first.error)}</Alert>;
  if (!first.data) return <p className="text-sm text-zinc-500">Loading…</p>;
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
        onChains(page.items);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      {first.data.syncing ? (
        <Alert tone="info">Older transactions are still being read: the list grows over the next hours.</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Card>
        <ActivityList items={items} showWallet={scope.walletId === undefined} />
        {next ? (
          <Button variant="secondary" className="mt-4" busy={busy} onClick={loadOlder}>
            Load older
          </Button>
        ) : null}
      </Card>
    </>
  );
}

function Activity(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const [chainId, setChainId] = useState('');
  const [includeSpam, setIncludeSpam] = useState(false);
  const [includeDust, setIncludeDust] = useState(false);
  const [chains, setChains] = useState<ReadonlyMap<string, string>>(new Map());

  const remember = useCallback((items: readonly ActivityItem[]) => {
    setChains((known) => new Map([...known, ...items.map((i) => [i.chainId, i.chainName] as const)]));
  }, []);
  // Networks seen so far feed the filter; the first page of every scope adds its own.
  const loadNetworks = useCallback(
    () => (tenant ? api.activity(tenant.id, { walletId, limit: 100 }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const sample = useApiData(loadNetworks, cacheKey('activity-networks', tenant?.id, walletId));
  const options = new Map([...chains, ...(sample.data?.items ?? []).map((i) => [i.chainId, i.chainName] as const)]);

  if (!tenant) return <p className="text-sm text-zinc-500">Loading…</p>;
  const scope: Scope = { tenantId: tenant.id, walletId, chainId, includeSpam, includeDust };
  return (
    <Page
      title="Activity"
      width="wide"
      description="Every transaction of your wallets, newest first, with exactly what entered and left the wallet."
    >
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2 text-zinc-400">
          Network
          <select
            value={chainId}
            onChange={(event) => {
              setChainId(event.target.value);
            }}
            className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-zinc-100"
          >
            <option value="">All networks</option>
            {[...options]
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-zinc-400">
          <input
            type="checkbox"
            checked={includeDust}
            onChange={(event) => {
              setIncludeDust(event.target.checked);
            }}
            className="size-4 accent-emerald-500"
          />
          Show micro-transactions (under $0.01)
        </label>
        <label className="flex items-center gap-2 text-zinc-400">
          <input
            type="checkbox"
            checked={includeSpam}
            onChange={(event) => {
              setIncludeSpam(event.target.checked);
            }}
            className="size-4 accent-emerald-500"
          />
          Show spam
        </label>
      </div>
      <Results
        key={`${walletId ?? 'all'}|${chainId}|${String(includeSpam)}|${String(includeDust)}`}
        scope={scope}
        onChains={remember}
      />
    </Page>
  );
}

/** Transaction history of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function ActivityPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Activity />
    </Suspense>
  );
}
