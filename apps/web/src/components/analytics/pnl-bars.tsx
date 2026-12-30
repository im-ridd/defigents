'use client';

import type { PnlCoin } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import type { Money } from '@/lib/money.tsx';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';
import { color } from '@/lib/theme.ts';

const GAIN = color('gain');
const LOSS = color('loss');
/** Coins drawn: the largest gains and losses; the table has them all. */
const SHOWN = 10;

interface Row {
  readonly coin: PnlCoin;
  readonly pnl: number;
  readonly cost: number | null;
}

/**
 * Profit or loss of each coin on what is still held, as bars either side of zero: gains to the
 * right in green, losses to the left in red. The sign is written on every bar, so the colour is
 * never the only cue (green and red are hard to tell apart for many). A tap or hover on a row
 * shows its figures underneath.
 */
export function PnlBars({ coins, money }: Readonly<{ coins: readonly PnlCoin[]; money: Money }>): JSX.Element {
  const [active, setActive] = useState<string | null>(null);
  const rows: Row[] = coins
    .flatMap((coin) => {
      const pnl = inCurrency(coin.unrealized, money);
      return pnl === null ? [] : [{ coin, pnl, cost: inCurrency(coin.cost, money) }];
    })
    .toSorted((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl))
    .slice(0, SHOWN)
    .toSorted((a, b) => b.pnl - a.pnl);
  if (rows.length === 0) return <p className="text-sm text-mute">No profit or loss to show yet.</p>;
  const largest = Math.max(...rows.map((r) => Math.abs(r.pnl)), 1e-12);
  const hasLoss = rows.some((r) => r.pnl < 0);
  const hasGain = rows.some((r) => r.pnl > 0);
  // Zero in the middle when both sides have bars, at an edge otherwise.
  let zero = 50;
  if (!hasLoss) zero = 0;
  else if (!hasGain) zero = 100;
  const span = hasLoss && hasGain ? 50 : 100;
  const shown = rows.find((r) => r.coin.key === active);
  return (
    <div>
      <ul
        className="space-y-1.5"
        onPointerLeave={() => {
          setActive(null);
        }}
      >
        {rows.map((row) => {
          const width = (Math.abs(row.pnl) / largest) * span;
          const left = row.pnl >= 0 ? zero : zero - width;
          const pct = percentOf(row.pnl, row.cost);
          return (
            <li key={row.coin.key}>
              <button
                type="button"
                aria-pressed={active === row.coin.key}
                onPointerEnter={() => {
                  setActive(row.coin.key);
                }}
                onClick={() => {
                  setActive(active === row.coin.key ? null : row.coin.key);
                }}
                className={cn(
                  'grid w-full grid-cols-[minmax(0,6rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-md px-1 py-1 text-left text-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_9rem]',
                  active === row.coin.key ? 'bg-raised' : 'hover:bg-raised',
                )}
              >
                <span className="truncate text-sub">{row.coin.name}</span>
                <span className="relative block h-6">
                  <span
                    aria-hidden
                    className="absolute top-0 bottom-0 w-px bg-edge"
                    style={{ left: `${String(zero)}%` }}
                  />
                  <span
                    aria-hidden
                    className="absolute top-1 bottom-1 rounded-[4px]"
                    style={{
                      left: `${String(left)}%`,
                      width: `${String(Math.max(width, 0.5))}%`,
                      background: row.pnl >= 0 ? GAIN : LOSS,
                    }}
                  />
                </span>
                <span className={cn('text-right text-xs whitespace-nowrap tabular-nums', tone(row.pnl))}>
                  {signed(row.pnl, money, 'compact')}
                  {pct === null ? null : <span className="ml-1 text-mute">{signedPercent(pct, 1)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 min-h-10 text-xs text-sub">
        {shown ? <Figures coin={shown.coin} money={money} /> : 'Tap or point at a coin for its figures.'}
      </p>
    </div>
  );
}

function Figures({ coin, money }: Readonly<{ coin: PnlCoin; money: Money }>): JSX.Element {
  const value = inCurrency(coin.value, money);
  const cost = inCurrency(coin.cost, money);
  const average = inCurrency(coin.averagePrice, money);
  const realized = inCurrency(coin.realized, money);
  return (
    <>
      <span className="font-medium text-ink">{coin.name}</span>: worth{' '}
      {value === null ? '—' : money.formatAmount(value)}, cost {cost === null ? '—' : money.formatAmount(cost)} (average{' '}
      {average === null ? '—' : money.formatAmount(average, 'fine')} each)
      {realized !== null && Math.abs(realized) > 0 ? `, realized ${signed(realized, money)}` : ''}.
    </>
  );
}
