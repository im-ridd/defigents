'use client';

import type { CoinHolding, HistoryRange, HistoryResponse, PnlCoin, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { matchesCoin } from '@/lib/coin-search.ts';
import { Badge, Card, cn, Toggle } from '@/components/ui.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { Change, RangePicker, useRangePreference } from '@/components/range-picker.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDateTime, formatPercent } from '@/lib/format.ts';
import { reasonText } from '@/lib/rebuilt.ts';
import { CURRENCY_NAMES, useMoney, type Money } from '@/lib/money.tsx';
import { inCurrency, percentOf } from '@/lib/pnl.ts';
import { useChoicePreference, useFlagPreference, usePageState } from '@/lib/preferences.ts';
import { usePnl } from '@/lib/use-pnl.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { coinHref, walletHref } from '@/lib/wallet-scope.ts';
import { ActivityList } from './activity-list.tsx';
import { TokenLogo } from './token-logo.tsx';

const NO_POINTS: HistoryResponse['points'] = [];

/** Networks and assets listed before "Show all": the long tail is usually dust. */
const TOP_NETWORKS = 6;
const TOP_ASSETS = 10;

/** Balances under this value are folded away by default (display only, still counted in the total). */
const SMALL_BALANCE_USD = 0.1;

const list = (names: readonly string[]): string => new Intl.ListFormat('en-US').format(names);

/** How the chart was built before the wallets were added (rebuilt from the history, block 4d), line by line. */
function rebuiltLines(rebuilt: HistoryResponse['rebuilt'] | undefined, money: Money): string[] {
  if (!rebuilt) return [];
  const lines: string[] = [];
  if (rebuilt.before !== null) {
    lines.push(
      'Past values are rebuilt from the transaction history, backwards from the latest balances read, back to the first transaction of each wallet.',
    );
  }
  if (rebuilt.reasons.length > 0) {
    lines.push(`Approximate on ${list(rebuilt.approximate)}, compared with the latest balance read:`);
    lines.push(...rebuilt.reasons.map((r) => reasonText(r, (usd) => money.format(usd))));
  }
  if (rebuilt.loading.length > 0) {
    lines.push(
      `Still reading the history of ${list(rebuilt.loading)}: until it is done, their value starts on the first day their balance was read.`,
    );
  }
  return lines;
}

/**
 * Under the chart: when it was last updated, always in place (the line no longer comes and goes
 * while another period loads), and how it was built behind a small button: the notes on networks
 * still being read or approximate, marked with an amber dot.
 */
/** When the balances were read; nothing while they load, nor for holdings entered by hand, never read. */
function updatedText(data: PortfolioResponse | undefined): string | null {
  if (data === undefined) return null;
  if (data.asOf !== null) return `Updated ${formatDateTime(data.asOf)}`;
  return data.coins.length > 0 ? null : 'Not read yet';
}

function ChartFooter({
  portfolio,
  history,
  money,
}: Readonly<{ portfolio: ApiData<PortfolioResponse>; history: ApiData<HistoryResponse>; money: Money }>) {
  const { data } = portfolio;
  const rebuilt = history.data?.rebuilt;
  const [open, setOpen] = useState(false);
  const lines = rebuiltLines(rebuilt, money);
  const updated = updatedText(data);
  const caveat = (rebuilt?.approximate.length ?? 0) > 0 || (rebuilt?.loading.length ?? 0) > 0;
  return (
    <div className="mt-3 text-xs text-zinc-500">
      <div className="flex min-h-5 flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {updated === null ? null : <span>{updated}</span>}
        {lines.length > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className="flex items-center gap-1.5 rounded hover:text-zinc-300"
          >
            {caveat ? <span aria-hidden className="size-1.5 rounded-full bg-amber-400" /> : null}
            About this chart
          </button>
        ) : null}
      </div>
      {data?.late.map((chain) => (
        <p key={chain.chainId} className="mt-1 text-center text-amber-300">
          {chain.name} not read since {formatDateTime(chain.since)}: its last known amounts are shown.
        </p>
      ))}
      <RefreshError requests={history.data ? [portfolio, history] : [portfolio]} className="mt-1 text-center" />
      {open && lines.length > 0 ? (
        <div className="mt-2 space-y-1">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The total in dollars, euros or bitcoin: a click moves to the next, for every value of the page
 * (remembered on this device).
 */
function TotalValue({ value, money }: Readonly<{ value: string; money: Money }>): JSX.Element {
  return (
    <button
      type="button"
      onClick={money.cycle}
      title={`Show in ${CURRENCY_NAMES[money.next]}`}
      className="mt-1 block rounded-lg text-left text-4xl font-semibold tracking-tight text-zinc-50 tabular-nums transition hover:text-emerald-200 sm:text-5xl"
    >
      {value}
    </button>
  );
}

/** The way to the analytics (profit and loss, composition): a pie chart, no figures before the click. */
function AnalyticsButton({ href }: Readonly<{ href: string }>): JSX.Element {
  return (
    <Link
      href={href}
      aria-label="Analytics"
      title="Analytics"
      className="-mt-1 -mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 transition hover:border-zinc-700 hover:text-emerald-300"
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-9-9v9z" />
        <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
      </svg>
    </Link>
  );
}

/** The chart, or why there is none: the total above it does not depend on it. */
function HistoryChart({
  history,
  points,
  range,
  money,
  onActive,
}: Readonly<{
  history: ApiData<HistoryResponse>;
  points: ChartPoint[];
  range: HistoryRange;
  money: Money;
  onActive: (point: ChartPoint | null) => void;
}>): JSX.Element {
  if (history.data === undefined && history.error !== undefined) {
    return <RefreshError requests={[history]} className="px-4 py-12 text-center" />;
  }
  return (
    <ValueChart points={points} busy={history.data?.range !== range} onActive={onActive} format={money.formatAmount} />
  );
}

/** Total, change and the value chart: the first thing on the page. Hovering shows that point. */
function SummaryCard({
  label,
  portfolio,
  money,
  history,
  range,
  onRange,
  analyticsHref,
}: Readonly<{
  label: string;
  analyticsHref: string;
  portfolio: ApiData<PortfolioResponse>;
  money: Money;
  history: ApiData<HistoryResponse>;
  range: HistoryRange;
  onRange: (r: HistoryRange) => void;
}>): JSX.Element {
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  // Each point in the currency shown, at the rate of its moment.
  const points: ChartPoint[] = (history.data?.points ?? NO_POINTS).map((p) => ({
    ts: p.ts,
    value: String(money.convert(p.totalUsd, p.rates)),
  }));
  // Found again by time: the points are rebuilt at every render (and on a change of currency).
  const at = hovered === null ? -1 : points.findIndex((p) => p.ts === hovered.ts);
  const active = points[at];
  const now = portfolio.data === undefined ? noFigure(portfolio) : money.format(portfolio.data.totalUsd);
  const value = active ? money.formatAmount(Number(active.value)) : now;
  const upTo = active ? points.slice(0, at + 1) : points;
  // The moment under the pointer; the last update is under the chart.
  const when = active ? formatDateTime(active.ts) : null;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-zinc-400">{label}</p>
        <AnalyticsButton href={analyticsHref} />
      </div>
      <TotalValue value={value} money={money} />
      <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
        <Change
          points={upTo}
          range={range}
          format={(amount) => money.formatAmount(amount, 'fine')}
          unit={CURRENCY_NAMES[money.currency]}
        />
        {when ? <span className="text-xs text-zinc-500">{when}</span> : null}
      </div>
      <div className="-mx-4 mt-4 sm:-mx-6">
        <HistoryChart history={history} points={points} range={range} money={money} onActive={setHovered} />
      </div>
      <div className="mt-3 flex justify-center">
        <RangePicker value={range} onChange={onRange} />
      </div>
      <ChartFooter portfolio={portfolio} history={history} money={money} />
    </Card>
  );
}

interface BarRow {
  key: string;
  label: string;
  valueUsd: string;
  href?: string;
}

/** Horizontal bars of one magnitude: label and value as text, a thin bar for the proportion. */
function BarList({ rows, money }: Readonly<{ rows: BarRow[]; money: Money }>): JSX.Element {
  const max = Math.max(...rows.map((r) => Number(r.valueUsd)), 0);
  if (rows.length === 0) return <p className="text-sm text-zinc-500">Nothing valued yet.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {row.href ? (
              <Link href={row.href} className="truncate text-zinc-200 hover:text-emerald-300 hover:underline">
                {row.label}
              </Link>
            ) : (
              <span className="truncate text-zinc-200">{row.label}</span>
            )}
            <span className="tabular-nums text-zinc-300">{money.format(row.valueUsd)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-zinc-800">
            <div
              className="h-1.5 rounded-full bg-[#10b981]"
              style={{ width: `${max > 0 ? Math.max(1, (Number(row.valueUsd) / max) * 100) : 0}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function NetworksCard({ portfolio, money }: Readonly<{ portfolio: PortfolioResponse; money: Money }>): JSX.Element {
  const [all, setAll] = usePageState('networks-all', false);
  const rows = portfolio.byChain.map((c) => ({ key: c.chainId, label: c.name, valueUsd: c.valueUsd }));
  const shown = all ? rows : rows.slice(0, TOP_NETWORKS);
  const more = rows.length - TOP_NETWORKS;
  return (
    <Card title="Networks">
      <BarList rows={shown} money={money} />
      {more > 0 ? (
        <button
          type="button"
          onClick={() => {
            setAll(!all);
          }}
          className="mt-4 text-sm text-zinc-500 hover:text-zinc-200"
        >
          {all ? 'Show fewer' : `Show all ${String(rows.length)} networks`}
        </button>
      ) : null}
    </Card>
  );
}

/** Wallets listed before "Show all", the largest first. */
const TOP_WALLETS = 6;

function WalletsCard({ portfolio, money }: Readonly<{ portfolio: PortfolioResponse; money: Money }>): JSX.Element {
  const [all, setAll] = usePageState('wallets-all', false);
  const rows = portfolio.byWallet.map((w) => ({
    key: w.walletId,
    label: w.label,
    valueUsd: w.valueUsd,
    href: walletHref(w.walletId),
  }));
  const shown = all ? rows : rows.slice(0, TOP_WALLETS);
  return (
    <Card
      title="Wallets"
      actions={
        <Link href="/wallets" className="text-sm text-zinc-400 hover:text-zinc-100">
          Manage
        </Link>
      }
    >
      <BarList rows={shown} money={money} />
      {rows.length > TOP_WALLETS ? (
        <button
          type="button"
          onClick={() => {
            setAll(!all);
          }}
          className="mt-4 text-sm text-zinc-500 hover:text-zinc-200"
        >
          {all ? 'Show fewer' : `Show all ${String(rows.length)} wallets`}
        </button>
      ) : null}
    </Card>
  );
}

/** Transactions shown on the home page; the Activity page has them all. */
const RECENT_ACTIVITY = 6;

function RecentActivityCard({ tenantId, walletId }: Readonly<{ tenantId: string; walletId: string | undefined }>) {
  const load = useCallback(() => api.activity(tenantId, { walletId, limit: RECENT_ACTIVITY }), [tenantId, walletId]);
  const recent = useApiData(load, cacheKey('activity-recent', tenantId, walletId));
  const { data, error } = recent;
  const href =
    walletId === undefined ? '/activity' : `/activity?${new URLSearchParams({ wallet: walletId }).toString()}`;
  return (
    <Card
      title="Recent activity"
      actions={
        <Link href={href} className="text-sm text-zinc-400 hover:text-zinc-100">
          See all
        </Link>
      }
    >
      <RefreshError requests={[recent]} className={data ? 'mb-3' : ''} />
      {data ? <ActivityList items={data.items} showWallet={walletId === undefined} /> : null}
      {data?.syncing ? <p className="mt-3 text-xs text-zinc-500">Older transactions are still being read.</p> : null}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </Card>
  );
}

/** Where a coin is: its network, or how many networks. */
function whereLabel(coin: CoinHolding, chains: ReadonlyMap<string, string>): string {
  const [only] = coin.chainIds;
  if (coin.chainIds.length === 1 && only !== undefined) return chains.get(only) ?? only;
  return `${String(coin.chainIds.length)} networks`;
}

/** Logo, name, then ticker and where it is held. */
function CoinName({ coin, where }: Readonly<{ coin: CoinHolding; where: string }>): JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TokenLogo url={coin.logoUrl} symbol={coin.symbol} load={!coin.spam} />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-zinc-100">{coin.name}</span>
          {coin.spam ? <Badge tone="bad">spam</Badge> : null}
          {!coin.spam && coin.valueUsd === null ? <Badge>no price</Badge> : null}
        </div>
        <div className="truncate text-xs text-zinc-500">
          {coin.symbol ?? '?'} · {where}
        </div>
      </div>
    </div>
  );
}

/** What the list's column shows: the day's change, or the profit or loss on what is held. */
type ListFigure = '24h' | 'pnl';
const LIST_FIGURES: readonly { value: ListFigure; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: 'pnl', label: 'P&L' },
];

/**
 * The list's figure for a coin, green up and red down: in percent, or as an amount after a click
 * (remembered on this device, for every row). The day's change counts the rate's move in euros or
 * bitcoin; the profit or loss is against the average cost (Analytics). Nothing without the figures.
 */
function CoinFigure({
  coin,
  figure,
  pnl,
  money,
  asAmount,
  onToggle,
  className,
}: Readonly<{
  coin: CoinHolding;
  figure: ListFigure;
  pnl: PnlCoin | undefined;
  money: Money;
  asAmount: boolean;
  onToggle: () => void;
  className?: string;
}>): JSX.Element | null {
  const change = figure === 'pnl' ? pnlChange(pnl, money) : dayChangeOf(coin, money);
  if (change === null) return null;
  // As shown (two decimals): a change that rounds to 0% is neither up nor down.
  const pct = change.pct === null ? null : Math.round(change.pct * 100) / 100;
  const direction = pct ?? change.amount;
  let tone = 'text-zinc-500 hover:bg-zinc-800';
  if (direction > 0) tone = 'text-emerald-400 hover:bg-emerald-500/10';
  else if (direction < 0) tone = 'text-red-400 hover:bg-red-500/10';
  let sign = '';
  if (direction > 0) sign = '+';
  else if (direction < 0) sign = '−';
  const amount = asAmount || pct === null;
  const shown = amount
    ? `${sign}${money.formatAmount(Math.abs(change.amount), 'fine')}`
    : `${sign}${formatPercent(String(Math.abs(pct)))}`;
  const what = figure === 'pnl' ? 'profit or loss' : '24h change';
  return (
    <button
      type="button"
      onClick={onToggle}
      title={asAmount ? `Show the ${what} in percent` : `Show the ${what} in ${CURRENCY_NAMES[money.currency]}`}
      className={cn('relative z-10 rounded px-1 tabular-nums transition', tone, className)}
    >
      {shown}
    </button>
  );
}

function dayChangeOf(coin: CoinHolding, money: Money): { amount: number; pct: number | null } | null {
  if (coin.change24hUsd === null || coin.valueUsd === null) return null;
  return money.dayChange(coin.valueUsd, coin.change24hUsd);
}

function pnlChange(pnl: PnlCoin | undefined, money: Money): { amount: number; pct: number | null } | null {
  if (!pnl) return null;
  const amount = inCurrency(pnl.unrealized, money);
  return amount === null ? null : { amount, pct: percentOf(amount, inCurrency(pnl.cost, money)) };
}

/**
 * One row per coin (every network and wrapper together); a click opens where it is held. The row's
 * link lies under its content, so the 24h change can be a button of its own.
 */
function CoinList({
  coins,
  chains,
  walletId,
  money,
  figure,
  pnl,
}: Readonly<{
  coins: CoinHolding[];
  chains: Map<string, string>;
  walletId: string | undefined;
  money: Money;
  figure: ListFigure;
  pnl: ReadonlyMap<string, PnlCoin>;
}>) {
  const [asAmount, setAsAmount] = useFlagPreference('day-change-in-usd', false);
  if (coins.length === 0) return <p className="text-sm text-zinc-500">No assets.</p>;
  const toggle = (): void => {
    setAsAmount(!asAmount);
  };
  return (
    <div>
      <div className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_8rem] gap-4 pb-2 text-xs uppercase text-zinc-500 sm:grid">
        <span>Asset</span>
        <span className="text-right">Price</span>
        <span className="text-right">{figure === 'pnl' ? 'P&L' : '24h'}</span>
        <span className="text-right">Value</span>
      </div>
      <ul className="divide-y divide-zinc-800">
        {coins.map((coin) => (
          <li
            key={coin.key}
            // `isolate`: the change button's z-index stays inside the row, under menus and sticky bars.
            className="relative isolate -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-lg px-2 py-3 hover:bg-zinc-800/40 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_8rem]"
          >
            <Link href={coinHref(coin.key, walletId)} aria-label={coin.name} className="absolute inset-0 rounded-lg" />
            <CoinName coin={coin} where={whereLabel(coin, chains)} />
            <span className="hidden text-right text-sm tabular-nums text-zinc-400 sm:block">
              {money.format(coin.priceUsd, 'fine')}
            </span>
            <span className="hidden text-right text-sm sm:block">
              <CoinFigure
                coin={coin}
                figure={figure}
                pnl={pnl.get(coin.key)}
                money={money}
                asAmount={asAmount}
                onToggle={toggle}
              />
            </span>
            <div className="text-right">
              <div className="text-sm font-medium tabular-nums text-zinc-100">
                {/* On phones the column is not there: the figure sits next to the value. */}
                <CoinFigure
                  coin={coin}
                  figure={figure}
                  pnl={pnl.get(coin.key)}
                  money={money}
                  asAmount={asAmount}
                  onToggle={toggle}
                  className="mr-1 text-xs font-normal sm:hidden"
                />
                {money.format(coin.valueUsd)}
              </div>
              <div className="text-xs tabular-nums text-zinc-500">
                {formatAmount(coin.amount)} {coin.symbol ?? ''}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function isSmall(coin: CoinHolding): boolean {
  return coin.valueUsd !== null && Number(coin.valueUsd) < SMALL_BALANCE_USD;
}

function hiddenSummary(hidden: PortfolioResponse['hidden']): string {
  const parts = [
    hidden.spam > 0 ? `${String(hidden.spam)} spam` : '',
    hidden.unpriced > 0 ? `${String(hidden.unpriced)} without a price` : '',
  ].filter((part) => part !== '');
  return parts.join(', ');
}

/** Under the list: show or hide spam and unpriced tokens (never counted in the total). */
function HiddenTokensToggle({
  hidden,
  includeHidden,
  onToggle,
}: Readonly<{ hidden: PortfolioResponse['hidden']; includeHidden: boolean; onToggle: (on: boolean) => void }>) {
  const count = hidden.spam + hidden.unpriced;
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onToggle(!includeHidden);
      }}
      className="mt-3 text-left text-sm text-zinc-500 hover:text-zinc-200"
    >
      {includeHidden
        ? 'Hide spam and tokens without a price'
        : `Show ${String(count)} hidden tokens (${hiddenSummary(hidden)}) — never counted in the total`}
    </button>
  );
}

/** Search of the coin list, at the right of the card's title. */
function CoinSearch({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <div className="relative w-40 sm:w-56">
      <input
        type="search"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="Search coins"
        aria-label="Search coins"
        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-1.5 pr-8 pl-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value === '' ? null : (
        <button
          type="button"
          onClick={() => {
            onChange('');
          }}
          aria-label="Clear the search"
          className="absolute inset-y-0 right-0 px-2.5 text-zinc-500 hover:text-zinc-200"
        >
          ×
        </button>
      )}
    </div>
  );
}

/** What the list shows: the figure next to each coin, and whether small balances are folded away. */
function AssetFilters({
  figure,
  onFigure,
  hideSmall,
  onHideSmall,
  small,
}: Readonly<{
  figure: ListFigure;
  onFigure: (figure: ListFigure) => void;
  hideSmall: boolean;
  onHideSmall: (on: boolean) => void;
  small: number;
}>) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <Toggle label="Figure" options={LIST_FIGURES} value={figure} onChange={onFigure} />
      <label className="flex items-center gap-2 text-sm text-zinc-400">
        <input
          type="checkbox"
          checked={hideSmall}
          onChange={(event) => {
            onHideSmall(event.target.checked);
          }}
          className="size-4 accent-emerald-500"
        />
        Hide under ${SMALL_BALANCE_USD.toFixed(2)}
        {hideSmall && small > 0 ? ` (${String(small)})` : ''}
      </label>
    </div>
  );
}

/** The coins to list: a search looks through every coin, small ones included, and lists every match. */
function coinsToList(
  coins: readonly CoinHolding[],
  options: { hideSmall: boolean; search: string; all: boolean },
): { shown: CoinHolding[]; listed: CoinHolding[]; small: number } {
  const visible = options.hideSmall ? coins.filter((c) => !isSmall(c)) : [...coins];
  const searching = options.search.trim() !== '';
  const shown = searching ? coins.filter((c) => matchesCoin(c, options.search)) : visible;
  const listed = options.all || searching ? shown : shown.slice(0, TOP_ASSETS);
  return { shown, listed, small: coins.length - visible.length };
}

/**
 * The portfolio with spam and tokens without a price, asked for only when they are shown: whether it
 * arrives or not, the total and the coins of the page stay.
 */
function useHiddenTokens(
  tenantId: string,
  walletId: string | undefined,
  shown: boolean,
): ApiData<PortfolioResponse | undefined> {
  const load = useCallback(
    () => (shown ? api.portfolio(tenantId, { walletId, includeHidden: 'true' }) : Promise.resolve(undefined)),
    [tenantId, walletId, shown],
  );
  return useApiData(load, shown ? cacheKey('portfolio', tenantId, walletId, true) : undefined);
}

/** The first coins and the button for the rest, or that the search found none. */
function CoinResults({
  search,
  shown,
  all,
  onAll,
  children,
}: Readonly<{ search: string; shown: number; all: boolean; onAll: (all: boolean) => void; children: ReactNode }>) {
  const searched = search.trim();
  if (searched !== '') {
    return <>{shown === 0 ? <p className="text-sm text-zinc-500">No coin matches “{searched}”.</p> : children}</>;
  }
  return (
    <>
      {children}
      {shown > TOP_ASSETS ? (
        <button
          type="button"
          onClick={() => {
            onAll(!all);
          }}
          className="mt-3 block text-sm font-medium text-emerald-400 hover:text-emerald-300"
        >
          {all ? 'Show top assets only' : `Show all ${String(shown)} assets`}
        </button>
      ) : null}
    </>
  );
}

function AssetsCard({
  tenantId,
  portfolio,
  money,
  walletId,
  chartReady,
}: Readonly<{
  tenantId: string;
  portfolio: ApiData<PortfolioResponse>;
  money: Money;
  walletId: string | undefined;
  chartReady: boolean;
}>) {
  const [includeHidden, setIncludeHidden] = usePageState('assets-hidden', false);
  const withHidden = useHiddenTokens(tenantId, walletId, includeHidden);
  const data = (includeHidden ? withHidden.data : undefined) ?? portfolio.data;
  const [hideSmall, setHideSmall] = useFlagPreference('hide-small-balances', true);
  const [all, setAll] = usePageState('assets-all', false);
  const [figure, setFigure] = useChoicePreference<ListFigure>('coin-list-figure', ['24h', 'pnl'], '24h');
  const [search, setSearch] = useState('');
  // The profit and loss is read only when shown (it goes through the whole history), and after the
  // total and the chart: together they would wait for it in the database.
  const pnl = usePnl(figure === 'pnl' && data && chartReady ? tenantId : undefined, walletId);
  const pnlByCoin = new Map((pnl.data?.coins ?? []).map((c) => [c.key, c]));
  const chainNames = new Map((data?.byChain ?? []).map((c) => [c.chainId, c.name]));
  const { shown, listed, small } = coinsToList(data?.coins ?? [], { hideSmall, search, all });
  return (
    <Card>
      {/* The search sits on the title's line, centred on it (a card header aligns to the top). */}
      <header className="mb-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-zinc-100">Assets</h2>
          <CoinSearch value={search} onChange={setSearch} />
        </div>
        {data && data.unpriced > 0 ? (
          <p className="mt-1 text-sm text-zinc-400">
            {data.unpriced} coin(s) not priced yet are not counted in the total.
          </p>
        ) : null}
      </header>
      <AssetFilters
        figure={figure}
        onFigure={setFigure}
        hideSmall={hideSmall}
        onHideSmall={setHideSmall}
        small={small}
      />
      <RefreshError
        // With coins on screen, the total's own line already says it could not be refreshed.
        requests={[...(data ? [] : [portfolio]), withHidden, ...(figure === 'pnl' ? [pnl] : [])]}
        className={data ? 'mb-3' : ''}
      />
      {data ? (
        <>
          <CoinResults search={search} shown={shown.length} all={all} onAll={setAll}>
            <CoinList
              coins={listed}
              chains={chainNames}
              walletId={walletId}
              money={money}
              figure={figure}
              pnl={pnlByCoin}
            />
          </CoinResults>
          <HiddenTokensToggle hidden={data.hidden} includeHidden={includeHidden} onToggle={setIncludeHidden} />
        </>
      ) : null}
      {data === undefined && portfolio.error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </Card>
  );
}

export type PortfolioViewProps = Readonly<{
  tenantId: string;
  /** One wallet's view; the whole workspace when absent. */
  walletId?: string;
  totalLabel: string;
  /** Card at the top of the side column (e.g. the selected wallet); the wallets breakdown when absent. */
  aside?: ReactNode;
}>;

/**
 * Dashboard of the workspace or of one wallet. Wide screens: summary and assets on the left (2/3),
 * wallets and networks on the right (1/3). Phones: one column, in reading order.
 */
export function PortfolioView({ tenantId, walletId, totalLabel, aside }: PortfolioViewProps): JSX.Element {
  const [range, setRange] = useRangePreference('portfolio');
  const loadPortfolio = useCallback(
    () => api.portfolio(tenantId, { walletId, includeHidden: 'false' }),
    [tenantId, walletId],
  );
  const loadHistory = useCallback(() => api.history(tenantId, { walletId, range }), [tenantId, walletId, range]);
  const portfolio = useApiData(loadPortfolio, cacheKey('portfolio', tenantId, walletId, false));
  const history = useApiData(loadHistory, cacheKey('history', tenantId, walletId, range));
  const money = useMoney(portfolio.data);

  const data = portfolio.data;
  const side = aside ?? (data && walletId === undefined ? <WalletsCard portfolio={data} money={money} /> : null);

  return (
    <div className="space-y-6">
      {/* Phones: one column in this order (chart, assets, wallets and networks, activity); the two
          column wrappers dissolve (display: contents) so their cards can be ordered together. */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-3">
        <div className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <div className="order-1 min-w-0 lg:order-none">
            <SummaryCard
              label={totalLabel}
              analyticsHref={walletHref(walletId, '/analytics')}
              portfolio={portfolio}
              money={money}
              history={history}
              range={range}
              onRange={setRange}
            />
          </div>
          <div className="order-2 min-w-0 lg:order-none">
            <AssetsCard
              tenantId={tenantId}
              portfolio={portfolio}
              money={money}
              walletId={walletId}
              chartReady={history.data !== undefined || history.error !== undefined}
            />
          </div>
          <div className="order-4 min-w-0 lg:order-none">
            <RecentActivityCard tenantId={tenantId} walletId={walletId} />
          </div>
        </div>
        <div className="order-3 flex min-w-0 flex-col gap-6 lg:order-none lg:sticky lg:top-20 lg:self-start">
          {side}
          {data ? <NetworksCard portfolio={data} money={money} /> : null}
        </div>
      </div>
    </div>
  );
}
