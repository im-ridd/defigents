'use client';

import type { PnlCoin } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { TokenLogo } from '@/components/token-logo.tsx';
import { cn, ShowMore, Toggle } from '@/components/ui.tsx';
import { formatDate } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';
import { coinHref } from '@/lib/wallet-scope.ts';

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

/**
 * Every coin's figures: average price, cost, value, profit or loss on what is held (in value and
 * percent of the cost), and what sales and swaps realized. Sortable; on phones two lines per coin.
 */
export function PnlTable({
  coins,
  money,
  walletId,
}: Readonly<{ coins: readonly PnlCoin[]; money: Money; walletId: string | undefined }>): JSX.Element {
  const [sort, setSort] = useState<Sort>('value');
  const [all, setAll] = useState(false);
  const sorted = coins.toSorted((a, b) =>
    sort === 'value'
      ? sortValue(b, sort, money) - sortValue(a, sort, money)
      : Math.abs(sortValue(b, sort, money)) - Math.abs(sortValue(a, sort, money)),
  );
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Toggle label="Sort by" options={SORTS} value={sort} onChange={setSort} />
      </div>
      <div className="hidden grid-cols-[minmax(0,1fr)_7rem_7rem_7rem_9rem_7rem] gap-3 pb-2 text-xs text-zinc-500 uppercase md:grid">
        <span>Coin</span>
        <span className="text-right">Avg price</span>
        <span className="text-right">Cost</span>
        <span className="text-right">Value</span>
        <span className="text-right">P&amp;L</span>
        <span className="text-right">Realized</span>
      </div>
      <ul className="divide-y divide-zinc-800">
        {shown.map((coin) => {
          const pnl = inCurrency(coin.unrealized, money);
          const cost = inCurrency(coin.cost, money);
          const pct = percentOf(pnl, cost);
          const realized = inCurrency(coin.realized, money);
          const average = inCurrency(coin.averagePrice, money);
          const value = inCurrency(coin.value, money);
          const note = costNote(coin);
          return (
            <li
              key={coin.key}
              className="relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-sm md:grid-cols-[minmax(0,1fr)_7rem_7rem_7rem_9rem_7rem]"
            >
              <Link
                href={coinHref(coin.key, walletId)}
                aria-label={coin.name}
                className="absolute inset-0 -z-10 rounded-lg hover:bg-zinc-800/40"
              />
              <div className="flex min-w-0 items-center gap-3">
                <TokenLogo url={coin.logoUrl} symbol={coin.symbol} load />
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-100">{coin.name}</p>
                  <p className="truncate text-xs text-zinc-500 md:hidden">
                    avg {average === null ? '—' : money.formatAmount(average, 'fine')} · cost{' '}
                    {cost === null ? '—' : money.formatAmount(cost)}
                  </p>
                  {note ? <p className="truncate text-xs text-amber-300/80">{note}</p> : null}
                </div>
              </div>
              <span className="hidden text-right tabular-nums text-zinc-300 md:block">
                {average === null ? '—' : money.formatAmount(average, 'fine')}
              </span>
              <span className="hidden text-right tabular-nums text-zinc-300 md:block">
                {cost === null ? '—' : money.formatAmount(cost)}
              </span>
              <span className="hidden text-right tabular-nums text-zinc-100 md:block">
                {value === null ? '—' : money.formatAmount(value)}
              </span>
              <span className={cn('text-right tabular-nums', tone(pnl))}>
                {signed(pnl, money)}
                <span className="block text-xs text-zinc-500 md:ml-1 md:inline">{signedPercent(pct)}</span>
              </span>
              <span className={cn('hidden text-right tabular-nums md:block', tone(realized))}>
                {realized === null || Math.abs(realized) < 1e-9 ? '—' : signed(realized, money)}
              </span>
            </li>
          );
        })}
      </ul>
      <ShowMore
        hidden={sorted.length - shown.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </div>
  );
}
