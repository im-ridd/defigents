'use client';

import type { PnlCoin } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableRow, type ColumnTitle } from '@/components/list-table.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { cn, Empty, Section, ShowMore, Toggle, WorkArea } from '@/components/ui.tsx';
import { formatDate, formatPercent } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { inCurrency, percentOf, pnlScale, signed, signedPercent, tone, type PnlScale } from '@/lib/pnl.ts';
import { coinHref } from '@/lib/wallet-scope.ts';
import { PnlBar } from './pnl-bar.tsx';

type Sort = 'value' | 'pnl' | 'realized';
const SORTS: readonly { value: Sort; label: string }[] = [
  { value: 'value', label: 'Value' },
  { value: 'pnl', label: 'P&L' },
  { value: 'realized', label: 'Realized' },
];
/** Rows before "Show more". */
const FIRST = 10;

function sortValue(coin: PnlCoin, sort: Sort, money: Money): number {
  if (sort === 'value') return inCurrency(coin.value, money) ?? 0;
  if (sort === 'realized') return inCurrency(coin.realized, money) ?? 0;
  return inCurrency(coin.unrealized, money) ?? 0;
}

/** Where a coin's cost comes from, when it is not the whole history. */
function costNote(coin: PnlCoin): string | null {
  if (coin.since !== null) {
    const share = coin.sinceShare === null ? '' : `${coin.sinceShare}% `;
    return `${share}priced at ${formatDate(coin.since)}, first seen`;
  }
  return coin.partial ? 'part of the cost unknown' : null;
}

/** The coins in the order chosen: by value, or by how much was made or lost, whichever the sign. */
function sortedBy(coins: readonly PnlCoin[], sort: Sort, money: Money): PnlCoin[] {
  const rank = (coin: PnlCoin): number => {
    const value = sortValue(coin, sort, money);
    return sort === 'value' ? value : Math.abs(value);
  };
  return coins.toSorted((a, b) => rank(b) - rank(a));
}

const METHOD =
  'Average cost. Coins received (rewards and airdrops too) cost their value on arrival; coins held before their history cost the price of the first day the app saw them; network fees are part of the cost. Transfers between your wallets change nothing. Not a tax calculation.';

/** Coin, value, bar and profit where there is some room; every column of the table where it fits. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_7rem_6rem_7rem] @min-[47rem]:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_6rem_5rem_6rem_5.5rem]';
const WIDE = 'hidden @min-[47rem]:block';
const MIDDLE = 'hidden @xl:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Coin' },
  { label: 'Avg price', className: WIDE },
  { label: 'Cost', className: WIDE },
  { label: 'Value' },
  { label: 'Loss | gain', align: 'center' },
  { label: 'P&L' },
  { label: 'Realized', className: WIDE },
];

interface CoinFigures {
  readonly value: string;
  readonly cost: string;
  readonly average: string;
  /** Null when nothing was sold. */
  readonly realized: number | null;
  readonly pnl: number | null;
  readonly pct: number | null;
  /** Percent of the whole portfolio, once it is known. */
  readonly share: string | null;
}

function figuresOf(coin: PnlCoin, money: Money, totalUsd: number | undefined): CoinFigures {
  const pnl = inCurrency(coin.unrealized, money);
  const cost = inCurrency(coin.cost, money);
  const average = inCurrency(coin.averagePrice, money);
  const value = inCurrency(coin.value, money);
  const realized = inCurrency(coin.realized, money);
  return {
    value: value === null ? '—' : money.formatAmount(value),
    cost: cost === null ? '—' : money.formatAmount(cost),
    average: average === null ? '—' : money.formatAmount(average, 'fine'),
    realized: realized === null || Math.abs(realized) < 1e-9 ? null : realized,
    pnl,
    pct: percentOf(pnl, cost),
    share:
      totalUsd && coin.value.usd !== null ? formatPercent(String((Number(coin.value.usd) / totalUsd) * 100)) : null,
  };
}

function CoinRow({
  coin,
  money,
  walletId,
  totalUsd,
  scale,
}: Readonly<{
  coin: PnlCoin;
  money: Money;
  walletId: string | undefined;
  totalUsd: number | undefined;
  scale: PnlScale;
}>): JSX.Element {
  const figures = figuresOf(coin, money, totalUsd);
  const realized = figures.realized === null ? '—' : signed(figures.realized, money);
  const note = costNote(coin);
  return (
    <ListTableRow columns={COLUMNS} href={coinHref(coin.key, walletId)} label={coin.name}>
      <div className="flex min-w-0 items-center gap-3">
        <TokenLogo url={coin.logoUrl} symbol={coin.symbol} load />
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{coin.name}</p>
          {/* What has no column of its own. */}
          <p className="text-xs text-mute @min-[47rem]:hidden">
            <span className="@xl:hidden">
              worth {figures.value}
              {figures.share === null ? '' : ` (${figures.share})`} ·{' '}
            </span>
            cost {figures.cost} · avg {figures.average}
            {figures.realized === null ? '' : ` · realized ${realized}`}
          </p>
          {note ? <p className="text-xs text-warn/80">{note}</p> : null}
        </div>
      </div>
      <span className={cn(WIDE, 'text-right tabular-nums text-sub')}>{figures.average}</span>
      <span className={cn(WIDE, 'text-right tabular-nums text-sub')}>{figures.cost}</span>
      <span className={cn(MIDDLE, 'text-right tabular-nums text-ink')}>
        {figures.value}
        {figures.share === null ? null : <span className="block text-xs text-mute">{figures.share}</span>}
      </span>
      <PnlBar value={figures.pnl} scale={scale} className={cn(MIDDLE, 'h-5')} />
      <span className={cn('text-right tabular-nums', tone(figures.pnl))}>
        {signed(figures.pnl, money)}
        <span className="block text-xs">{signedPercent(figures.pct)}</span>
      </span>
      <span className={cn(WIDE, 'text-right tabular-nums', tone(figures.realized))}>{realized}</span>
      <PnlBar value={figures.pnl} scale={scale} className="col-span-2 h-1.5 @xl:hidden" />
    </ListTableRow>
  );
}

/**
 * Every coin's figures: average price, cost, value with its share of the portfolio, profit or loss on
 * what is held (as a bar, in value and in percent of the cost), and what sales and swaps realized.
 * Sortable; with less room the columns go under the name of the coin.
 */
export function PnlTable({
  coins,
  money,
  walletId,
  totalUsd,
}: Readonly<{
  coins: readonly PnlCoin[];
  money: Money;
  walletId: string | undefined;
  /** What the whole portfolio is worth, for the shares; they come later when it is not known yet. */
  totalUsd: number | undefined;
}>): JSX.Element {
  const [sort, setSort] = useState<Sort>('value');
  const [all, setAll] = useState(false);
  const sorted = sortedBy(coins, sort, money);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  // On every coin, not on the ones shown: the bars keep their length when the list opens.
  const scale = pnlScale(coins.map((c) => inCurrency(c.unrealized, money) ?? 0));
  return (
    <WorkArea>
      <Section title="Every coin" actions={<Toggle label="Sort by" options={SORTS} value={sort} onChange={setSort} />}>
        {coins.length === 0 ? (
          <Empty>No profit or loss to show yet.</Empty>
        ) : (
          <ListTable columns={COLUMNS} head={HEAD}>
            {shown.map((coin) => (
              <CoinRow key={coin.key} coin={coin} money={money} walletId={walletId} totalUsd={totalUsd} scale={scale} />
            ))}
          </ListTable>
        )}
        <ShowMore
          hidden={sorted.length - shown.length}
          open={all}
          onToggle={() => {
            setAll(!all);
          }}
        />
        <p className="mt-4 max-w-3xl text-xs text-mute">{METHOD}</p>
      </Section>
    </WorkArea>
  );
}
