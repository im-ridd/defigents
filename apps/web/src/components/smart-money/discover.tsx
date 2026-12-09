'use client';

import type {
  AccountSize,
  DiscoverResponse,
  DiscoverSort,
  DiscoverTrader,
  TraderDirection,
  TraderStyle,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useMemo, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo, shortAddress } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { usePageState } from '@/lib/preferences.ts';
import {
  DIRECTION_LABELS,
  fractionPercent,
  plainPercent,
  STYLE_LABELS,
  traderHref,
  traderName,
} from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { FilterButton, InfoButton } from '../sheet.tsx';
import { Alert, Badge, cn, Toggle } from '../ui.tsx';
import { FollowButton } from './follow-button.tsx';

const SORTS: readonly { value: DiscoverSort; label: string; hint: string }[] = [
  {
    value: 'steady',
    label: 'Steady',
    hint: 'Profitable in most of the last six fortnights, with small falls of the account. Only the accounts already analysed.',
  },
  {
    value: 'month',
    label: 'Hot this month',
    hint: 'The largest profits of the last 30 days on the Hyperliquid leaderboard.',
  },
];

const SIZES: readonly { value: AccountSize; label: string }[] = [
  { value: 'any', label: 'Any size' },
  { value: 'small', label: '< $100k' },
  { value: 'medium', label: '$100k–1M' },
  { value: 'large', label: '$1M+' },
];

const STYLES = Object.entries(STYLE_LABELS) as [TraderStyle, string][];
const DIRECTIONS = Object.entries(DIRECTION_LABELS) as [TraderDirection, string][];

/** Below this many analysed traders, an empty Steady list means "not yet", not "none". */
const EARLY_ANALYSIS = 50;

const SELECT = 'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100';

function Metric({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums text-zinc-100">{children}</dd>
    </div>
  );
}

function Pnl({ usd, money }: Readonly<{ usd: string | null | undefined; money: Money }>): JSX.Element {
  if (usd === null || usd === undefined) return <>—</>;
  const value = money.convert(usd);
  return <span className={tone(value)}>{signed(value, money, 'compact')}</span>;
}

/** The three figures that explain the trader's place in the ranking. */
function RankingFigures({ trader, sort }: Readonly<{ trader: DiscoverTrader; sort: DiscoverSort }>): JSX.Element {
  const money = useMoney();
  const { analysis, leaderboard } = trader;
  if (sort === 'month' || !analysis) {
    return (
      <>
        <Metric label="PnL 30d">
          <Pnl usd={leaderboard?.pnlMonth} money={money} />
        </Metric>
        <Metric label="ROI 30d">{fractionPercent(leaderboard?.roiMonth) || '—'}</Metric>
        <Metric label="Account">{leaderboard ? money.format(leaderboard.accountValue, 'compact') : '—'}</Metric>
      </>
    );
  }
  return (
    <>
      <Metric label="Good fortnights">
        {analysis.positiveFortnights} of {analysis.fortnights}
      </Metric>
      <Metric label="Max fall">{plainPercent(analysis.maxDrawdown)}</Metric>
      <Metric label="90-day return">{fractionPercent(analysis.return90d) || '—'}</Metric>
    </>
  );
}

/** What kind of trader it is: vault, style, direction, a provider's label. */
function TraderBadges({ trader }: Readonly<{ trader: DiscoverTrader }>): JSX.Element | null {
  const { analysis, vault, smartMoney } = trader;
  if (!analysis && !vault && !smartMoney) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {vault ? <Badge>Vault</Badge> : null}
      {analysis ? <Badge>{STYLE_LABELS[analysis.style]}</Badge> : null}
      {analysis ? <Badge>{DIRECTION_LABELS[analysis.direction]}</Badge> : null}
      {smartMoney ? <Badge tone="good">Nansen smart money</Badge> : null}
    </div>
  );
}

/** The line under the figures: the vault's deposits, APR and leader, or the account and its volume. */
function CardFooter({ trader, sort }: Readonly<{ trader: DiscoverTrader; sort: DiscoverSort }>): JSX.Element | null {
  const money = useMoney();
  const { leaderboard, vault } = trader;
  if (vault) {
    return (
      <p className="text-xs text-zinc-500">
        Deposits {money.format(vault.tvl, 'compact')} · APR {fractionPercent(vault.apr) || '—'} · led by{' '}
        <span className="font-mono">{shortAddress(vault.leader)}</span>
      </p>
    );
  }
  if (!leaderboard || sort === 'month') return null;
  return (
    <p className="text-xs text-zinc-500">
      Account {money.format(leaderboard.accountValue, 'compact')} · volume 30d{' '}
      {money.format(leaderboard.volumeMonth, 'compact')}
    </p>
  );
}

function TraderCard({
  trader,
  sort,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  trader: DiscoverTrader;
  sort: DiscoverSort;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  const name = traderName(trader);
  return (
    <li className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 sm:gap-3 sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <Link prefetch={false} href={traderHref(trader.address)} className="group min-w-0">
          <p className="truncate font-medium text-zinc-100 group-hover:underline">
            {name ?? shortAddress(trader.address)}
          </p>
          {name === null ? null : (
            <p className="truncate font-mono text-xs text-zinc-500">{shortAddress(trader.address)}</p>
          )}
        </Link>
        <FollowButton
          tenantId={tenantId}
          address={trader.address}
          name={name}
          followedId={trader.followedId}
          canEdit={canEdit}
          onFollowed={onFollowed}
        />
      </div>
      <TraderBadges trader={trader} />
      <dl className="grid grid-cols-3 gap-3">
        <RankingFigures trader={trader} sort={sort} />
      </dl>
      <CardFooter trader={trader} sort={sort} />
    </li>
  );
}

function Check({
  label,
  checked,
  onChange,
  disabled = false,
}: Readonly<{ label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }>): JSX.Element {
  return (
    <label className={cn('flex items-center gap-2 text-zinc-400', disabled && 'opacity-50')}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-4 accent-emerald-500"
      />
      {label}
    </label>
  );
}

interface FilterState {
  readonly style: TraderStyle | '';
  readonly direction: TraderDirection | '';
  readonly size: AccountSize;
  readonly showAll: boolean;
  readonly nansen: boolean;
  readonly vaults: boolean;
}

function Filters({
  value,
  set,
  nansenListed,
}: Readonly<{
  value: FilterState;
  set: <K extends keyof FilterState>(key: K, next: FilterState[K]) => void;
  /** Whether the server has Nansen's labels (it needs a key). */
  nansenListed: boolean;
}>): JSX.Element {
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-2">
        <Check
          label="Only Nansen smart money"
          checked={value.nansen}
          disabled={!nansenListed}
          onChange={(next) => {
            set('nansen', next);
          }}
        />
        <Check
          label="Only vaults"
          checked={value.vaults}
          onChange={(next) => {
            set('vaults', next);
          }}
        />
      </div>
      <div className="space-y-1.5">
        <p className="text-zinc-400">Account size</p>
        <Toggle
          label="Account size"
          options={SIZES}
          value={value.size}
          onChange={(next) => {
            set('size', next);
          }}
          className="w-fit max-w-full"
        />
      </div>
      <label className="block space-y-1.5">
        <span className="block text-zinc-400">Style</span>
        <select
          value={value.style}
          onChange={(event) => {
            set('style', STYLES.find(([style]) => style === event.target.value)?.[0] ?? '');
          }}
          className={SELECT}
        >
          <option value="">Every style</option>
          {STYLES.map(([style, label]) => (
            <option key={style} value={style}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="block text-zinc-400">Direction</span>
        <select
          value={value.direction}
          onChange={(event) => {
            set('direction', DIRECTIONS.find(([direction]) => direction === event.target.value)?.[0] ?? '');
          }}
          className={SELECT}
        >
          <option value="">Any direction</option>
          {DIRECTIONS.map(([direction, label]) => (
            <option key={direction} value={direction}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <Check
        label="Show bots and market makers"
        checked={value.showAll}
        onChange={(next) => {
          set('showAll', next);
        }}
      />
    </div>
  );
}

/** What the rankings and the badges mean, behind the "i". */
function ListInfo(): JSX.Element {
  return (
    <InfoButton title="The list">
      {SORTS.map((s) => (
        <p key={s.value}>
          <span className="font-medium text-zinc-100">{s.label}</span>: {s.hint}
        </p>
      ))}
      <p>
        <span className="font-medium text-zinc-100">Vault</span>: a Hyperliquid vault holding $100k or more, where a
        leader trades the money anyone can deposit. Follow one like a trader.
      </p>
      <p>
        <span className="font-medium text-zinc-100">Nansen smart money</span>: a trader Nansen labels smart money on
        Hyperliquid.
      </p>
      <p>Bots, market makers and scalpers are hidden unless the filters ask for them; vaults never are.</p>
      <p className="text-zinc-400">Never a single score: last month&apos;s best are mostly the trend&apos;s.</p>
    </InfoButton>
  );
}

/** Where the list comes from and how fresh it is. */
function Source({ data }: Readonly<{ data: DiscoverResponse }>): JSX.Element {
  if (data.listedAt === null) {
    return <Alert>The Hyperliquid leaderboard has not been read yet: it is read once a day.</Alert>;
  }
  const count = new Intl.NumberFormat('en-US');
  return (
    <p className="text-xs text-zinc-500">
      {count.format(data.candidates)} accounts of $25k+ from the Hyperliquid leaderboard, read{' '}
      {formatAgo(data.listedAt)} · {count.format(data.analyzed)} analysed so far
    </p>
  );
}

/** The filters as stored for the page, one key each. */
function useFilters(): [FilterState, <K extends keyof FilterState>(key: K, next: FilterState[K]) => void] {
  const [style, setStyle] = usePageState<TraderStyle | ''>('smart-style', '');
  const [direction, setDirection] = usePageState<TraderDirection | ''>('smart-direction', '');
  const [size, setSize] = usePageState<AccountSize>('smart-size', 'any');
  const [showAll, setShowAll] = usePageState('smart-all', false);
  const [nansen, setNansen] = usePageState('smart-nansen', false);
  const [vaults, setVaults] = usePageState('smart-vaults', false);
  const value = useMemo(
    () => ({ style, direction, size, showAll, nansen, vaults }),
    [style, direction, size, showAll, nansen, vaults],
  );
  const set = useCallback(
    <K extends keyof FilterState>(key: K, next: FilterState[K]) => {
      const setters: { [P in keyof FilterState]: (v: FilterState[P]) => void } = {
        style: setStyle,
        direction: setDirection,
        size: setSize,
        showAll: setShowAll,
        nansen: setNansen,
        vaults: setVaults,
      };
      setters[key](next);
    },
    [setStyle, setDirection, setSize, setShowAll, setNansen, setVaults],
  );
  return [value, set];
}

/**
 * Traders worth a look before following anyone (ADR 0032): one list of Hyperliquid accounts, vaults
 * and Nansen's traders among them, with the figures that explain their place; never a single
 * score (the spike showed last month's best are mostly the trend's).
 */
export function Discover({
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{ tenantId: string; canEdit: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const [sort, setSort] = usePageState<DiscoverSort>('smart-sort', 'steady');
  const [filters, setFilter] = useFilters();
  const { style, direction, size, showAll, nansen, vaults } = filters;
  const load = useCallback(
    () =>
      api.discover(tenantId, {
        sort,
        style: style === '' ? undefined : style,
        direction: direction === '' ? undefined : direction,
        size,
        showAll: showAll ? 'true' : 'false',
        nansen: nansen ? 'true' : 'false',
        vaults: vaults ? 'true' : 'false',
      }),
    [tenantId, sort, style, direction, size, showAll, nansen, vaults],
  );
  const discover = useApiData(
    load,
    cacheKey('smart-discover', tenantId, sort, style, direction, size, showAll, nansen, vaults),
  );
  const reload = discover.reload;
  const followed = useCallback(async () => {
    await Promise.all([reload(), onFollowed()]);
  }, [reload, onFollowed]);
  const data = discover.data;
  // The filters changed from their default.
  const active = [style !== '', direction !== '', size !== 'any', showAll, nansen, vaults].filter(Boolean).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Toggle label="Ranking" options={SORTS} value={sort} onChange={setSort} className="w-fit" />
        <FilterButton active={active}>
          <Filters value={filters} set={setFilter} nansenListed={data?.smartMoneyLists ?? true} />
        </FilterButton>
        <ListInfo />
      </div>
      {sort === 'month' ? (
        <Alert tone="warning">
          Last month&apos;s winners are mostly the traders on the right side of the trend: when it turns, they can lose
          as fast. Look at the steady ones before following.
        </Alert>
      ) : null}
      {discover.error === undefined ? null : <Alert tone="error">{errorMessage(discover.error)}</Alert>}
      {data ? <Source data={data} /> : null}
      {data && nansen && !data.smartMoneyLists ? (
        <Alert>Nansen&apos;s labels appear once the server has a Nansen key: they are read once a day.</Alert>
      ) : null}
      {data ? (
        <TraderGrid
          data={data}
          sort={sort}
          vaults={vaults}
          tenantId={tenantId}
          canEdit={canEdit}
          onFollowed={followed}
        />
      ) : (
        <p className="text-sm text-zinc-500">Loading…</p>
      )}
    </div>
  );
}

function emptyText(early: boolean, vaults: boolean): string {
  if (early) return 'Few traders are analysed yet: a few hundred are analysed through each day. Look again later.';
  if (vaults) return 'No vault matches. Vaults are read with the leaderboard, once a day.';
  return 'No trader matches. Try other filters.';
}

function TraderGrid({
  data,
  sort,
  vaults,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  data: DiscoverResponse;
  sort: DiscoverSort;
  vaults: boolean;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  if (data.sort !== sort) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (data.traders.length === 0) {
    const early = sort === 'steady' && data.analyzed < EARLY_ANALYSIS;
    return <p className="text-sm text-zinc-500">{emptyText(early, vaults)}</p>;
  }
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.traders.map((t) => (
        <TraderCard
          key={t.address}
          trader={t}
          sort={sort}
          tenantId={tenantId}
          canEdit={canEdit}
          onFollowed={onFollowed}
        />
      ))}
    </ul>
  );
}
