'use client';

import type { MoveKind, MoveSource, MovesQuery, TraderMove } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { usePageState } from '@/lib/preferences.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Alert, Button, Card, Toggle } from '../ui.tsx';
import { MoveList } from './move-list.tsx';
import { StoryFeed } from './stories.tsx';

const PAGE_SIZE = 40;

type View = 'stories' | 'transactions';

const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'stories', label: 'Stories' },
  { value: 'transactions', label: 'All transactions' },
];

type Weight = 'notable' | 'all';

const WEIGHTS: readonly { value: Weight; label: string }[] = [
  { value: 'notable', label: 'What matters' },
  { value: 'all', label: 'Everything' },
];

const SOURCES: readonly { value: MoveSource; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'hyperliquid', label: 'Hyperliquid' },
  { value: 'evm', label: 'EVM' },
];

const KINDS: readonly { value: MoveKind | ''; label: string }[] = [
  { value: '', label: 'Every move' },
  { value: 'open', label: 'Opened' },
  { value: 'increase', label: 'Added to' },
  { value: 'reduce', label: 'Reduced' },
  { value: 'close', label: 'Closed' },
  { value: 'flip', label: 'Flipped' },
  { value: 'swap', label: 'Swaps' },
  { value: 'send', label: 'Sent' },
  { value: 'receive', label: 'Received' },
];

const MIN_VALUES: readonly { value: string; label: string }[] = [
  { value: '0', label: 'Any size' },
  { value: '10000', label: '$10k+' },
  { value: '100000', label: '$100k+' },
  { value: '1000000', label: '$1M+' },
];

interface Filters {
  readonly tenantId: string;
  readonly followedId: string | undefined;
  readonly source: MoveSource;
  readonly kind: MoveKind | '';
  readonly minValue: string;
}

function query(filters: Filters, before?: string): MovesQuery {
  return {
    followedId: filters.followedId,
    source: filters.source,
    kind: filters.kind === '' ? undefined : filters.kind,
    minValue: filters.minValue === '0' ? undefined : filters.minValue,
    before,
    limit: PAGE_SIZE,
  };
}

/** The pages of one set of filters; new filters remount it (see `key` below). */
function Pages({ filters, empty }: Readonly<{ filters: Filters; empty: JSX.Element }>): JSX.Element {
  const { tenantId, followedId, source, kind, minValue } = filters;
  const loadFirst = useCallback(
    () => api.moves(tenantId, query({ tenantId, followedId, source, kind, minValue })),
    [tenantId, followedId, source, kind, minValue],
  );
  const first = useApiData(loadFirst, cacheKey('smart-moves', tenantId, followedId, source, kind, minValue));
  const [older, setOlder] = useState<{ moves: TraderMove[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (first.error !== undefined) return <Alert tone="error">{errorMessage(first.error)}</Alert>;
  if (!first.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const moves = [...first.data.moves, ...(older?.moves ?? [])];
  const next = older ? older.next : first.data.nextBefore;
  if (moves.length === 0) return empty;

  const loadOlder = (): void => {
    if (!next) return;
    setBusy(true);
    setError(null);
    api
      .moves(tenantId, query(filters, next))
      .then((page) => {
        setOlder({ moves: [...(older?.moves ?? []), ...page.moves], next: page.nextBefore });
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
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Card>
        <MoveList moves={moves} showTrader={followedId === undefined} />
        {next ? (
          <Button variant="secondary" className="mt-4" busy={busy} onClick={loadOlder}>
            Load older
          </Button>
        ) : null}
      </Card>
    </>
  );
}

/** The filters of the transaction list: kind and size. */
function TransactionFilters({
  kind,
  minValue,
  onKind,
  onMinValue,
}: Readonly<{
  kind: MoveKind | '';
  minValue: string;
  onKind: (kind: MoveKind | '') => void;
  onMinValue: (minValue: string) => void;
}>): JSX.Element {
  return (
    <>
      <Toggle label="Size" options={MIN_VALUES} value={minValue} onChange={onMinValue} />
      <label className="flex items-center gap-2 text-zinc-400">
        <span className="sr-only">Kind of move</span>
        <select
          value={kind}
          onChange={(event) => {
            onKind(KINDS.find((k) => k.value === event.target.value)?.value ?? '');
          }}
          className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-zinc-100"
        >
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/**
 * What the followed wallets did, newest first. By default told as stories (ADR 0033): a trader's
 * orders on one market are one story, and only those that weigh on the trader show. "All
 * transactions" keeps every order, swap and transfer, with filters by kind and size. On a trader's
 * page, that trader's only.
 */
export function Feed({
  tenantId,
  followedId,
  empty,
}: Readonly<{ tenantId: string; followedId?: string | undefined; empty: JSX.Element }>): JSX.Element {
  // Kept for this tab: coming back finds the same filters (one set for the feed, one for pages).
  const scope = followedId === undefined ? 'feed' : 'trader';
  const [view, setView] = usePageState<View>(`smart-${scope}-view`, 'stories');
  const [source, setSource] = usePageState<MoveSource>(`smart-${scope}-source`, 'all');
  const [weight, setWeight] = usePageState<Weight>(`smart-${scope}-weight`, 'notable');
  const [kind, setKind] = usePageState<MoveKind | ''>(`smart-${scope}-kind`, '');
  const [minValue, setMinValue] = usePageState(`smart-${scope}-min`, '0');
  const showAll = useCallback(() => {
    setWeight('all');
  }, [setWeight]);
  const stories = view === 'stories';
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Toggle label="View" options={VIEWS} value={view} onChange={setView} />
        <Toggle label="Source" options={SOURCES} value={source} onChange={setSource} />
        {stories ? (
          <Toggle label="Weight" options={WEIGHTS} value={weight} onChange={setWeight} />
        ) : (
          <TransactionFilters kind={kind} minValue={minValue} onKind={setKind} onMinValue={setMinValue} />
        )}
      </div>
      {stories ? (
        <StoryFeed
          key={`${followedId ?? 'all'}|${source}|${weight}`}
          filters={{ tenantId, followedId, source, notable: weight === 'notable' }}
          empty={empty}
          onShowAll={showAll}
        />
      ) : (
        <Pages
          key={`${followedId ?? 'all'}|${source}|${kind}|${minValue}`}
          filters={{ tenantId, followedId, source, kind, minValue }}
          empty={empty}
        />
      )}
    </div>
  );
}
