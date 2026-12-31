'use client';

import type { ActivityItem, ManagedWalletView, PortfolioResponse, SwapOrderView } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { ActivityRow } from '@/components/activity-list.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Button, cn, Empty, ShowMore } from '@/components/ui.tsx';
import type { KnownAsset } from '@/lib/agents-swap.ts';
import { api } from '@/lib/api.ts';
import { momentName } from '@/lib/days.ts';
import { useAgentOperations } from '@/lib/use-agent-operations.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { useReloadSoon } from '@/lib/use-poll.ts';
import { useWalletSwaps } from '@/lib/use-wallet-swaps.ts';
import { moveId, walletActivity, type OwnMove, type WalletEntry } from '@/lib/wallet-activity.ts';
import { SendNotes, SendRow, type SendNames } from './send-row.tsx';
import { SwapNotes, SwapRow, type SwapNames } from './swap-row.tsx';

const PAGE = 25;
/** On a phone the bots and the value are under the list: only the first ones, until asked (as `nth-child` below says). */
const FIRST_SHOWN = 5;
/** Once something finished, the worker reads its transaction a few seconds later. */
const AFTER_CHANGE_MS = [15_000, 45_000] as const;

interface Names {
  readonly send: SendNames;
  readonly swap: SwapNames;
  readonly chains: ReadonlyMap<string, string>;
}

/** The transactions of the wallet, receives included, a page at a time. */
function useTransactions(
  tenantId: string,
  walletId: string,
): {
  read: ReturnType<typeof useApiData<Awaited<ReturnType<typeof api.activity>>>>;
  items: readonly ActivityItem[];
  /** The way to an older page, while there is one. */
  next: string | null;
  loadOlder: ReturnType<typeof useCall>;
  older: () => void;
  refresh: () => Promise<void>;
} {
  const load = useCallback(
    () => api.activity(tenantId, { managedWalletId: walletId, limit: PAGE }),
    [tenantId, walletId],
  );
  const read = useApiData(load, cacheKey('activity-agent', tenantId, walletId));
  const [pages, setPages] = useState<{ items: readonly ActivityItem[]; next: string | null } | null>(null);
  const loadOlder = useCall();
  const next = (pages === null ? read.data?.next : pages.next) ?? null;
  const older = (): void => {
    if (next === null) return;
    loadOlder.run(async () => {
      const page = await api.activity(tenantId, { managedWalletId: walletId, limit: PAGE, before: next });
      setPages((now) => ({ items: [...(now?.items ?? []), ...page.items], next: page.next }));
    });
  };
  const { reload } = read;
  const paged = pages !== null;
  // The older pages go on from the first as it was: read again, it would leave a hole between them.
  const refresh = useCallback(() => (paged ? Promise.resolve() : reload()), [paged, reload]);
  return { read, items: [...(read.data?.items ?? []), ...(pages?.items ?? [])], next, loadOlder, older, refresh };
}

type Cancel = ((swap: SwapOrderView) => Promise<void>) | undefined;

function OwnRow({
  own,
  at,
  names,
  now,
  onCancel,
}: Readonly<{ own: OwnMove; at: string; names: Names; now: Date; onCancel: Cancel }>): JSX.Element {
  const when = momentName(at, now);
  if (own.kind === 'send') {
    const { chain } = own.operation;
    return (
      <SendRow operation={own.operation} names={names.send} chainName={names.chains.get(chain) ?? chain} when={when} />
    );
  }
  const { chain } = own.swap;
  return (
    <SwapRow
      swap={own.swap}
      names={names.swap}
      chainName={names.chains.get(chain) ?? chain}
      when={when}
      onCancel={onCancel}
    />
  );
}

/** What the app knows of a transaction it made. */
function OwnNotes({ own, names }: Readonly<{ own: OwnMove | null; names: Names }>): JSX.Element | null {
  if (own === null) return null;
  return own.kind === 'send' ? (
    <SendNotes operation={own.operation} names={names.send} />
  ) : (
    <SwapNotes swap={own.swap} names={names.swap} />
  );
}

function Entry({ entry, names, now }: Readonly<{ entry: WalletEntry; names: Names; now: Date }>): JSX.Element {
  if (entry.kind === 'own')
    return <OwnRow own={entry.own} at={entry.at} names={names} now={now} onCancel={undefined} />;
  return (
    <ActivityRow item={entry.item} showWallet={false} when={momentName(entry.at, now)}>
      <OwnNotes own={entry.own} names={names} />
    </ActivityRow>
  );
}

const entryKey = (entry: WalletEntry): string =>
  entry.kind === 'own' ? moveId(entry.own) : `${entry.item.walletId}-${entry.item.chainId}-${entry.item.hash}`;

const createdAt = (own: OwnMove): string => (own.kind === 'send' ? own.operation.createdAt : own.swap.createdAt);

/** What is not finished, with the orders that wait: above the rest, where it can still be cancelled. */
function UnderWay({
  moves,
  ...row
}: Readonly<{ moves: readonly OwnMove[]; names: Names; now: Date; onCancel: Cancel }>): JSX.Element | null {
  if (moves.length === 0) return null;
  return (
    <section>
      <h3 className="border-b border-line pb-2 text-sm text-sub">Under way</h3>
      <ul className="divide-y divide-line">
        {moves.map((own) => (
          <OwnRow key={moveId(own)} own={own} at={createdAt(own)} {...row} />
        ))}
      </ul>
    </section>
  );
}

/**
 * All a managed wallet did, the newest first: its transactions on chain, and what was sent, swapped and ordered from
 * here. What is both is there once; a withdrawal of which the venue gives no transaction stays beside its arrival. What is
 * not finished comes before.
 */
export function WalletActivity({
  tenantId,
  walletId,
  wallets,
  portfolio,
  canManage,
  onSettled,
}: Readonly<{
  tenantId: string;
  walletId: string;
  wallets: readonly ManagedWalletView[];
  portfolio: PortfolioResponse | undefined;
  canManage: boolean;
  /** A send or a swap finished: balances changed. */
  onSettled: () => Promise<void>;
}>): JSX.Element {
  const [now] = useState(() => new Date());
  const [all, setAll] = useState(false);
  const { read, items, next, loadOlder, older, refresh } = useTransactions(tenantId, walletId);
  const refreshSoon = useReloadSoon(refresh, AFTER_CHANGE_MS);
  const settled = useCallback(() => {
    refreshSoon();
    return onSettled();
  }, [refreshSoon, onSettled]);
  const sends = useAgentOperations(tenantId, walletId, settled);
  const swaps = useWalletSwaps(tenantId, walletId, settled);
  const loadBook = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(loadBook, cacheKey('withdrawal-addresses', tenantId));
  const loadOffer = useCallback(() => api.swapTokens(tenantId), [tenantId]);
  const offer = useApiData(loadOffer, cacheKey('swap-tokens', tenantId));

  const requests = [read, { data: sends.operations, error: sends.error }, { data: swaps.swaps, error: swaps.error }];
  const failed = <RefreshError requests={requests} />;
  // Before all three are there a movement could show twice, or change place.
  if (requests.some(({ data, error }) => data === undefined && error === undefined)) return <Empty>Loading…</Empty>;

  const assets = portfolio?.assets ?? [];
  const known: KnownAsset[] = assets.flatMap((a) =>
    a.symbol === null || a.decimals === null ? [] : [{ asset: a.assetId, symbol: a.symbol, decimals: a.decimals }],
  );
  const names: Names = {
    send: {
      wallets,
      book: book.data?.addresses ?? [],
      assets: new Map(assets.map((a) => [a.assetId, { symbol: a.symbol, decimals: a.decimals }])),
    },
    swap: { known, offer: offer.data },
    chains: new Map([
      ...(offer.data?.chains ?? []).map((c): [string, string] => [c.chain, c.name]),
      ...(portfolio?.byChain ?? []).map((c): [string, string] => [c.chainId, c.name]),
    ]),
  };
  const own: OwnMove[] = [
    ...(sends.operations ?? []).map((operation): OwnMove => ({ kind: 'send', operation })),
    ...(swaps.swaps ?? []).map((swap): OwnMove => ({ kind: 'swap', swap })),
  ];
  const { underWay, past } = walletActivity(items, next === null, own);
  const folded = !all && past.length > FIRST_SHOWN;
  return (
    <div className="space-y-4">
      {failed}
      {swaps.cancelError === null ? null : <Alert tone="error">{swaps.cancelError}</Alert>}
      <UnderWay moves={underWay} names={names} now={now} onCancel={canManage ? swaps.cancel : undefined} />
      {past.length === 0 && underWay.length === 0 ? <Empty>Nothing yet.</Empty> : null}
      <ul className={cn('divide-y divide-line', folded && 'max-lg:[&>*:nth-child(n+6)]:hidden')}>
        {past.map((entry) => (
          <Entry key={entryKey(entry)} entry={entry} names={names} now={now} />
        ))}
      </ul>
      <div className={cn('space-y-4', folded && 'max-lg:hidden')}>
        {read.data?.syncing ? <p className="text-xs text-mute">Older transactions are still being read.</p> : null}
        {loadOlder.error === null ? null : <Alert tone="error">{loadOlder.error}</Alert>}
        {next === null ? null : (
          <div className="flex justify-center">
            <Button variant="ghost" busy={loadOlder.busy} onClick={older}>
              Load older
            </Button>
          </div>
        )}
      </div>
      <div className="lg:hidden">
        <ShowMore
          hidden={past.length - FIRST_SHOWN}
          open={all}
          onToggle={() => {
            setAll(!all);
          }}
        />
      </div>
    </div>
  );
}
