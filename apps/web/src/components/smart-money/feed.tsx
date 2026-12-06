'use client';

import type { MoveKind, MoveSource, MovesQuery, TraderMove } from '@defigents/api-contract';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { usePageState } from '@/lib/preferences.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { FilterButton, FilterGroup } from '../sheet.tsx';
import { Alert, Button, Card, Toggle } from '../ui.tsx';
import { MoveList } from './move-list.tsx';
import { StoryFeed } from './stories.tsx';

const PAGE_SIZE = 40;

/**
 * What the feed shows: the stories that weigh on the trader (ADR 0033), every story, or every
 * order, swap and transfer one by one.
 */
type Show = 'notable' | 'all' | 'transactions';

const SHOWS: readonly { value: Show; label: string }[] = [
  { value: 'notable', label: 'Main moves' },
  { value: 'all', label: 'All moves' },
  { value: 'transactions', label: 'Every transaction' },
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

/** The kind and size of the transactions, in the filter panel. */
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
      <FilterGroup label="Size">
        <Toggle label="Size" options={MIN_VALUES} value={minValue} onChange={onMinValue} className="w-fit max-w-full" />
      </FilterGroup>
      <label className="block space-y-1.5">
        <span className="block text-zinc-400">Kind of move</span>
        <select
          value={kind}
          onChange={(event) => {
            onKind(KINDS.find((k) => k.value === event.target.value)?.value ?? '');
          }}
          className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100"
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
 * orders on one market are one story, and only those that weigh on the trader show. "Every
 * transaction" keeps each order, swap and transfer, with filters by kind and size. The choices sit
 * in one filter panel (SM-2f). With `followedId`, that trader's only.
 */
export function Feed({
  tenantId,
  followedId,
  scope = followedId === undefined ? 'feed' : 'trader',
  empty,
  actions,
}: Readonly<{
  tenantId: string;
  followedId?: string | undefined;
  /** Whose filters: kept for the tab, one set for the feed and one for the trader pages. */
  scope?: 'feed' | 'trader';
  empty: JSX.Element;
  /** Shown on the right of the filter button. */
  actions?: ReactNode;
}>): JSX.Element {
  const [show, setShow] = usePageState<Show>(`smart-${scope}-show`, 'notable');
  const [source, setSource] = usePageState<MoveSource>(`smart-${scope}-source`, 'all');
  const [kind, setKind] = usePageState<MoveKind | ''>(`smart-${scope}-kind`, '');
  const [minValue, setMinValue] = usePageState(`smart-${scope}-min`, '0');
  const showAll = useCallback(() => {
    setShow('all');
  }, [setShow]);
  const stories = show !== 'transactions';
  const label = [
    SHOWS.find((o) => o.value === show)?.label ?? '',
    source === 'all' ? null : SOURCES.find((o) => o.value === source)?.label,
  ]
    .filter(Boolean)
    .join(' · ');
  const active = [source !== 'all', !stories && kind !== '', !stories && minValue !== '0'].filter(Boolean).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterButton label={label} active={active}>
          <FilterGroup label="Show">
            <Toggle label="Show" options={SHOWS} value={show} onChange={setShow} className="w-fit max-w-full" />
          </FilterGroup>
          <FilterGroup label="Source">
            <Toggle label="Source" options={SOURCES} value={source} onChange={setSource} className="w-fit" />
          </FilterGroup>
          {stories ? null : (
            <TransactionFilters kind={kind} minValue={minValue} onKind={setKind} onMinValue={setMinValue} />
          )}
        </FilterButton>
        {actions}
      </div>
      {stories ? (
        <StoryFeed
          key={`${followedId ?? 'all'}|${source}|${show}`}
          filters={{ tenantId, followedId, source, notable: show === 'notable' }}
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
