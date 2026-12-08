'use client';

import type {
  AccountSize,
  DiscoverLens,
  DiscoverResponse,
  DiscoverTrader,
  SmartMoneyScope,
  TraderDirection,
  TraderStyle,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX, type ReactNode } from 'react';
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
import { FilterButton, FilterGroup, InfoButton } from '../sheet.tsx';
import { Alert, Badge, cn, Toggle } from '../ui.tsx';
import { FollowButton } from './follow-button.tsx';

/** The lenses in three groups: the leaderboard's traders (two rankings), the vaults, Nansen's lists. */
type LensGroup = 'traders' | 'vaults' | 'nansen';
type TraderRanking = Extract<DiscoverLens, 'steady' | 'month'>;

const GROUPS: readonly { value: LensGroup; label: string }[] = [
  { value: 'traders', label: 'Traders' },
  { value: 'vaults', label: 'Vaults' },
  { value: 'nansen', label: 'Nansen' },
];

const RANKINGS: readonly { value: TraderRanking; label: string }[] = [
  { value: 'steady', label: 'Steady' },
  { value: 'month', label: 'Hot this month' },
];

const LENS_NAMES: Readonly<Record<DiscoverLens, string>> = {
  steady: 'Traders · Steady',
  month: 'Traders · Hot this month',
  vaults: 'Vaults',
  nansen: 'Nansen smart money',
};

function groupOf(lens: DiscoverLens): LensGroup {
  return lens === 'vaults' || lens === 'nansen' ? lens : 'traders';
}

const LENS_HINTS: Readonly<Record<DiscoverLens, string>> = {
  steady:
    'Profitable in most of the last six fortnights, with small falls of the account. Bots, market makers and scalpers are hidden.',
  month: 'The largest profits of the last 30 days on the Hyperliquid leaderboard.',
  vaults:
    'Hyperliquid vaults holding $100k or more, largest first: a leader trades the money anyone can deposit. Follow one like a trader.',
  nansen: "Traders Nansen labels as smart money, with Nansen's numbers over 30 days.",
};

const SIZES: readonly { value: AccountSize; label: string }[] = [
  { value: 'any', label: 'Any size' },
  { value: 'small', label: '< $100k' },
  { value: 'medium', label: '$100k–1M' },
  { value: 'large', label: '$1M+' },
];

const SCOPES: readonly { value: SmartMoneyScope; label: string }[] = [
  { value: 'hyperliquid', label: 'Hyperliquid' },
  { value: 'evm', label: 'EVM' },
];

const STYLES = Object.entries(STYLE_LABELS) as [TraderStyle, string][];
const DIRECTIONS = Object.entries(DIRECTION_LABELS) as [TraderDirection, string][];

/** Below this many analysed traders, an empty Steady lens means "not yet", not "none". */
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

/** The three figures that explain why a trader is in the lens. */
function LensMetrics({ trader, lens }: Readonly<{ trader: DiscoverTrader; lens: DiscoverLens }>): JSX.Element {
  const money = useMoney();
  const { analysis, leaderboard, smartMoney } = trader;
  if (lens === 'nansen') {
    return (
      <>
        <Metric label="PnL 30d">
          <Pnl usd={smartMoney?.pnlUsd} money={money} />
        </Metric>
        <Metric label="ROI 30d">{fractionPercent(smartMoney?.roi) || '—'}</Metric>
        <Metric label="Trades">{smartMoney?.trades ?? '—'}</Metric>
      </>
    );
  }
  if (lens === 'vaults') {
    return (
      <>
        <Metric label="Deposits">{trader.vault ? money.format(trader.vault.tvl, 'compact') : '—'}</Metric>
        <Metric label="90-day return">{fractionPercent(analysis?.return90d) || '—'}</Metric>
        <Metric label="Max fall">{plainPercent(analysis?.maxDrawdown)}</Metric>
      </>
    );
  }
  if (lens === 'month' || !analysis) {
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
function TraderBadges({ trader, lens }: Readonly<{ trader: DiscoverTrader; lens: DiscoverLens }>): JSX.Element | null {
  const { analysis, vault } = trader;
  const labelled = trader.smartMoney !== null && lens !== 'nansen';
  if (!analysis && !vault && !labelled) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {vault ? <Badge>Vault</Badge> : null}
      {analysis ? <Badge>{STYLE_LABELS[analysis.style]}</Badge> : null}
      {analysis ? <Badge>{DIRECTION_LABELS[analysis.direction]}</Badge> : null}
      {labelled ? <Badge tone="good">Nansen smart money</Badge> : null}
    </div>
  );
}

/** The line under the figures: the vault's APR and leader, or the account and its volume. */
function CardFooter({ trader, lens }: Readonly<{ trader: DiscoverTrader; lens: DiscoverLens }>): JSX.Element | null {
  const money = useMoney();
  const { leaderboard, vault } = trader;
  if (lens === 'vaults' && vault) {
    return (
      <p className="text-xs text-zinc-500">
        APR {fractionPercent(vault.apr) || '—'} on Hyperliquid · led by{' '}
        <span className="font-mono">{shortAddress(vault.leader)}</span>
      </p>
    );
  }
  if (!leaderboard || lens === 'month' || lens === 'vaults') return null;
  return (
    <p className="text-xs text-zinc-500">
      Account {money.format(leaderboard.accountValue, 'compact')} · volume 30d{' '}
      {money.format(leaderboard.volumeMonth, 'compact')}
    </p>
  );
}

function TraderCard({
  trader,
  lens,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  trader: DiscoverTrader;
  lens: DiscoverLens;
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
      <TraderBadges trader={trader} lens={lens} />
      <dl className="grid grid-cols-3 gap-3">
        <LensMetrics trader={trader} lens={lens} />
      </dl>
      <CardFooter trader={trader} lens={lens} />
    </li>
  );
}

function Filters({
  style,
  setStyle,
  direction,
  setDirection,
  size,
  setSize,
  showAll,
  setShowAll,
}: Readonly<{
  style: TraderStyle | '';
  setStyle: (value: TraderStyle | '') => void;
  direction: TraderDirection | '';
  setDirection: (value: TraderDirection | '') => void;
  size: AccountSize;
  setSize: (value: AccountSize) => void;
  showAll: boolean;
  setShowAll: (value: boolean) => void;
}>): JSX.Element {
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1.5">
        <p className="text-zinc-400">Account size</p>
        <Toggle label="Account size" options={SIZES} value={size} onChange={setSize} className="w-fit max-w-full" />
      </div>
      <label className="block space-y-1.5">
        <span className="block text-zinc-400">Style</span>
        <select
          value={style}
          onChange={(event) => {
            setStyle(STYLES.find(([value]) => value === event.target.value)?.[0] ?? '');
          }}
          className={SELECT}
        >
          <option value="">Every style</option>
          {STYLES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="block text-zinc-400">Direction</span>
        <select
          value={direction}
          onChange={(event) => {
            setDirection(DIRECTIONS.find(([value]) => value === event.target.value)?.[0] ?? '');
          }}
          className={SELECT}
        >
          <option value="">Any direction</option>
          {DIRECTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-zinc-400">
        <input
          type="checkbox"
          checked={showAll}
          onChange={(event) => {
            setShowAll(event.target.checked);
          }}
          className="size-4 accent-emerald-500"
        />
        Show bots and market makers
      </label>
    </div>
  );
}

/**
 * The lens chosen above the list, not in the filter panel: Traders, Vaults or Nansen, and for the
 * traders how they are ranked. What each lens shows sits behind the "i".
 */
function LensBar({
  lens,
  ranking,
  onLens,
}: Readonly<{ lens: DiscoverLens; ranking: TraderRanking; onLens: (lens: DiscoverLens) => void }>): JSX.Element {
  const group = groupOf(lens);
  return (
    <div className="flex items-center gap-2">
      <div role="group" aria-label="Lens" className="flex flex-wrap gap-2">
        {GROUPS.map((g) => (
          <button
            key={g.value}
            type="button"
            aria-pressed={group === g.value}
            onClick={() => {
              onLens(g.value === 'traders' ? ranking : g.value);
            }}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-sm font-medium',
              group === g.value
                ? 'border-emerald-400/60 bg-emerald-400/10 text-zinc-50'
                : 'border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100',
            )}
          >
            {g.label}
          </button>
        ))}
      </div>
      <InfoButton title="The lenses">
        {(Object.keys(LENS_NAMES) as DiscoverLens[]).map((l) => (
          <p key={l}>
            <span className="font-medium text-zinc-100">{LENS_NAMES[l]}</span>: {LENS_HINTS[l]}
          </p>
        ))}
        <p className="text-zinc-400">Never a single score: last month&apos;s best are mostly the trend&apos;s.</p>
      </InfoButton>
    </div>
  );
}

/** Where the list comes from and how fresh it is. */
function Source({ data, lens }: Readonly<{ data: DiscoverResponse; lens: DiscoverLens }>): JSX.Element | null {
  if (lens === 'nansen') return null;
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

/**
 * Traders worth a look before following anyone (ADR 0032): lenses with the figures that explain
 * them, never a single score (the spike showed last month's best are mostly the trend's).
 */
export function Discover({
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{ tenantId: string; canEdit: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const [lens, setLens] = usePageState<DiscoverLens>('smart-lens', 'steady');
  // The traders' ranking last chosen, for when the Traders lens is picked again.
  const [ranking, setRanking] = usePageState<TraderRanking>('smart-ranking', 'steady');
  const chooseLens = useCallback(
    (next: DiscoverLens) => {
      setLens(next);
      if (next === 'steady' || next === 'month') setRanking(next);
    },
    [setLens, setRanking],
  );
  const [scope, setScope] = usePageState<SmartMoneyScope>('smart-scope', 'hyperliquid');
  const [style, setStyle] = usePageState<TraderStyle | ''>('smart-style', '');
  const [direction, setDirection] = usePageState<TraderDirection | ''>('smart-direction', '');
  const [size, setSize] = usePageState<AccountSize>('smart-size', 'any');
  const [showAll, setShowAll] = usePageState('smart-all', false);
  const load = useCallback(
    () =>
      api.discover(tenantId, {
        lens,
        scope,
        style: style === '' ? undefined : style,
        direction: direction === '' ? undefined : direction,
        size,
        showAll: showAll ? 'true' : 'false',
      }),
    [tenantId, lens, scope, style, direction, size, showAll],
  );
  const discover = useApiData(load, cacheKey('smart-discover', tenantId, lens, scope, style, direction, size, showAll));
  const reload = discover.reload;
  const followed = useCallback(async () => {
    await Promise.all([reload(), onFollowed()]);
  }, [reload, onFollowed]);
  const data = discover.data;
  // The filters changed from their default.
  const active =
    lens === 'nansen'
      ? Number(scope !== 'hyperliquid')
      : [style !== '', direction !== '', size !== 'any', showAll].filter(Boolean).length;
  return (
    <div className="space-y-4">
      <LensBar lens={lens} ranking={ranking} onLens={chooseLens} />
      <div className="flex flex-wrap items-center gap-2">
        {groupOf(lens) === 'traders' ? (
          <Toggle label="Ranking" options={RANKINGS} value={ranking} onChange={chooseLens} className="w-fit" />
        ) : null}
        <FilterButton active={active}>
          {lens === 'nansen' ? (
            <FilterGroup label="Market">
              <Toggle label="Market" options={SCOPES} value={scope} onChange={setScope} className="w-fit" />
            </FilterGroup>
          ) : (
            <Filters {...{ style, setStyle, direction, setDirection, size, setSize, showAll, setShowAll }} />
          )}
        </FilterButton>
      </div>
      {lens === 'month' ? (
        <Alert tone="warning">
          Last month&apos;s winners are mostly the traders on the right side of the trend: when it turns, they can lose
          as fast. Look at the steady ones before following.
        </Alert>
      ) : null}
      {discover.error === undefined ? null : <Alert tone="error">{errorMessage(discover.error)}</Alert>}
      {data ? <Source data={data} lens={lens} /> : null}
      {data && lens === 'nansen' && !data.smartMoneyLists ? (
        <Alert>Nansen&apos;s lists appear once the server has a Nansen key: they are read once a day.</Alert>
      ) : null}
      {data ? (
        <TraderGrid data={data} lens={lens} tenantId={tenantId} canEdit={canEdit} onFollowed={followed} />
      ) : (
        <p className="text-sm text-zinc-500">Loading…</p>
      )}
    </div>
  );
}

function emptyText(lens: DiscoverLens, early: boolean): string {
  if (early) return 'Few traders are analysed yet: a few hundred are analysed through each day. Look again later.';
  if (lens === 'vaults') return 'No vault matches. Vaults are read with the leaderboard, once a day.';
  return 'No trader matches. Try other filters.';
}

function TraderGrid({
  data,
  lens,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  data: DiscoverResponse;
  lens: DiscoverLens;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  if (data.lens !== lens) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (data.traders.length === 0) {
    const early = lens === 'steady' && data.analyzed < EARLY_ANALYSIS;
    return <p className="text-sm text-zinc-500">{emptyText(lens, early)}</p>;
  }
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.traders.map((t) => (
        <TraderCard
          key={t.address}
          trader={t}
          lens={lens}
          tenantId={tenantId}
          canEdit={canEdit}
          onFollowed={onFollowed}
        />
      ))}
    </ul>
  );
}
