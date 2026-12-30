'use client';

import type { CoinHolding, PnlCoin, PortfolioResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { ListTable, ListTableRow } from '@/components/list-table.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Badge, cn, Empty, Section, TextButton, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { matchesCoin } from '@/lib/coin-search.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import { CURRENCY_NAMES, type Money } from '@/lib/money.tsx';
import { inCurrency, percentOf } from '@/lib/pnl.ts';
import { useChoicePreference, useFlagPreference, usePageState } from '@/lib/preferences.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { usePnl } from '@/lib/use-pnl.ts';
import { coinHref } from '@/lib/wallet-scope.ts';

/** Coins listed before "Show all": the long tail is usually dust. */
const TOP_ASSETS = 10;

/** Balances under this value are folded away by default (display only, still counted in the total). */
const SMALL_BALANCE_USD = 0.1;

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
          <span className="truncate font-medium text-ink">{coin.name}</span>
          {coin.spam ? <Badge tone="bad">spam</Badge> : null}
          {!coin.spam && coin.valueUsd === null ? <Badge>no price</Badge> : null}
        </div>
        <div className="truncate text-xs text-mute">
          <span className="@xl:hidden">{formatAmount(coin.amount)} </span>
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
}: Readonly<{
  coin: CoinHolding;
  figure: ListFigure;
  pnl: PnlCoin | undefined;
  money: Money;
  asAmount: boolean;
  onToggle: () => void;
}>): JSX.Element | null {
  const change = figure === 'pnl' ? pnlChange(pnl, money) : dayChangeOf(coin, money);
  if (change === null) return null;
  // As shown (two decimals): a change that rounds to 0% is neither up nor down.
  const pct = change.pct === null ? null : Math.round(change.pct * 100) / 100;
  const direction = pct ?? change.amount;
  let tone = 'text-mute hover:bg-strong';
  if (direction > 0) tone = 'text-gain hover:bg-gain/10';
  else if (direction < 0) tone = 'text-loss hover:bg-loss/10';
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
      className={cn('relative z-10 -mx-1 rounded px-1 tabular-nums transition', tone)}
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

const COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_7rem_6rem_9rem]';

/**
 * One row per coin (every network and wrapper together); a click opens where it is held, while the
 * row's change is a button of its own.
 */
function CoinList({
  coins,
  chains,
  walletId,
  money,
  figure,
  pnl,
}: Readonly<{
  coins: readonly CoinHolding[];
  chains: ReadonlyMap<string, string>;
  walletId: string | undefined;
  money: Money;
  figure: ListFigure;
  pnl: ReadonlyMap<string, PnlCoin>;
}>): JSX.Element {
  const [asAmount, setAsAmount] = useFlagPreference('day-change-in-usd', false);
  if (coins.length === 0) return <Empty>No assets.</Empty>;
  const figureOf = (coin: CoinHolding): JSX.Element => (
    <CoinFigure
      coin={coin}
      figure={figure}
      pnl={pnl.get(coin.key)}
      money={money}
      asAmount={asAmount}
      onToggle={() => {
        setAsAmount(!asAmount);
      }}
    />
  );
  return (
    <ListTable
      columns={COLUMNS}
      head={[{ label: 'Asset' }, { label: 'Price' }, { label: figure === 'pnl' ? 'P&L' : '24h' }, { label: 'Value' }]}
    >
      {coins.map((coin) => (
        <ListTableRow key={coin.key} columns={COLUMNS} href={coinHref(coin.key, walletId)} label={coin.name}>
          <CoinName coin={coin} where={whereLabel(coin, chains)} />
          <span className="hidden text-right tabular-nums text-sub @xl:block">
            {money.format(coin.priceUsd, 'fine')}
          </span>
          <span className="hidden text-right @xl:block">{figureOf(coin)}</span>
          <div className="text-right tabular-nums">
            <div className="font-medium text-ink">{money.format(coin.valueUsd)}</div>
            <div className="hidden text-xs text-mute @xl:block">
              {formatAmount(coin.amount)} {coin.symbol ?? ''}
            </div>
            {/* Without its column, the figure sits under the value. */}
            <div className="text-xs @xl:hidden">{figureOf(coin)}</div>
          </div>
        </ListTableRow>
      ))}
    </ListTable>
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
    <TextButton
      quiet
      className="mt-3"
      onClick={() => {
        onToggle(!includeHidden);
      }}
    >
      {includeHidden
        ? 'Hide spam and tokens without a price'
        : `Show ${String(count)} hidden tokens (${hiddenSummary(hidden)}) — never counted in the total`}
    </TextButton>
  );
}

/** Search of the coin list, at the right of its title; on phones on a line of its own. */
function CoinSearch({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
      <input
        type="search"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="Search coins"
        aria-label="Search coins"
        className="w-full rounded-lg border border-edge bg-page py-1.5 pr-8 pl-3 text-sm text-ink placeholder:text-mute focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value === '' ? null : (
        <button
          type="button"
          onClick={() => {
            onChange('');
          }}
          aria-label="Clear the search"
          className="absolute inset-y-0 right-0 px-2.5 text-mute hover:text-ink"
        >
          ×
        </button>
      )}
    </div>
  );
}

/** Whether small balances are folded away, and how many there are. */
function HideSmall({
  checked,
  onChange,
  small,
}: Readonly<{ checked: boolean; onChange: (on: boolean) => void; small: number }>): JSX.Element {
  return (
    <label className="flex items-center gap-2 text-sm text-sub">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="size-4 accent-accent"
      />
      Hide under ${SMALL_BALANCE_USD.toFixed(2)}
      {checked && small > 0 ? ` (${String(small)})` : ''}
    </label>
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

/** The button for the coins after the first ones; a search lists every match by itself. */
function AllCoins({
  search,
  shown,
  all,
  onAll,
}: Readonly<{ search: string; shown: number; all: boolean; onAll: (all: boolean) => void }>): JSX.Element | null {
  if (search.trim() !== '' || shown <= TOP_ASSETS) return null;
  return (
    <TextButton
      onClick={() => {
        onAll(!all);
      }}
    >
      {all ? 'Show top assets only' : `Show all ${String(shown)} assets`}
    </TextButton>
  );
}

/** The coins held, the most valuable first: searched, folded, with the day's change or the profit and loss. */
export function Assets({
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
}>): JSX.Element {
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
    <Section
      title="Assets"
      hint={
        data && data.unpriced > 0
          ? `${String(data.unpriced)} coin(s) not priced yet are not counted in the total.`
          : undefined
      }
      actions={
        <div className="flex items-center gap-2 max-sm:w-full">
          <Toggle label="Figure" options={LIST_FIGURES} value={figure} onChange={setFigure} />
          <CoinSearch value={search} onChange={setSearch} />
        </div>
      }
      wideActions
    >
      <RefreshError
        // With coins on screen, the total's own line already says it could not be refreshed.
        requests={[...(data ? [] : [portfolio]), withHidden, ...(figure === 'pnl' ? [pnl] : [])]}
        className={data ? 'mb-3' : ''}
      />
      {data ? (
        <>
          {shown.length === 0 && search.trim() !== '' ? (
            <Empty>No coin matches “{search.trim()}”.</Empty>
          ) : (
            <CoinList
              coins={listed}
              chains={chainNames}
              walletId={walletId}
              money={money}
              figure={figure}
              pnl={pnlByCoin}
            />
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            <AllCoins search={search} shown={shown.length} all={all} onAll={setAll} />
            <HideSmall checked={hideSmall} onChange={setHideSmall} small={small} />
          </div>
          <HiddenTokensToggle hidden={data.hidden} includeHidden={includeHidden} onToggle={setIncludeHidden} />
        </>
      ) : null}
      {data === undefined && portfolio.error === undefined ? <Empty>Loading…</Empty> : null}
    </Section>
  );
}
