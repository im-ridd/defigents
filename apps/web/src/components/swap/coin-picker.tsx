'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { cn } from '@/components/ui.tsx';
import { coinsLike, networksOf } from '@/lib/deposit-swap.ts';
import { CoinMark } from './coin-box.tsx';
import { NetworkRow } from './network-row.tsx';

function CoinRow({
  coin,
  chosen,
  onPick,
}: Readonly<{ coin: DepositSwapCoinView; chosen: boolean; onPick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onPick}
      className={cn(
        'flex w-full items-center gap-4 rounded-xl px-3 py-2.5 text-left transition',
        chosen ? 'bg-emerald-400/10' : 'hover:bg-white/5',
      )}
    >
      <CoinMark coin={coin} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-zinc-100">{coin.symbol}</span>
        <span className="block truncate text-xs text-zinc-400">on {coin.network}</span>
      </span>
      {chosen ? (
        <span aria-hidden className="text-emerald-300">
          ✓
        </span>
      ) : null}
    </button>
  );
}

/** Which coin, on which network: searched by name, or narrowed to one network. */
export function CoinPicker({
  title,
  coins,
  chosen,
  onPick,
  onClose,
}: Readonly<{
  title: string;
  coins: readonly DepositSwapCoinView[];
  /** The coin of this side now. */
  chosen: string;
  onPick: (asset: string) => void;
  onClose: () => void;
}>): JSX.Element {
  const [search, setSearch] = useState('');
  const [chain, setChain] = useState<string | null>(null);
  const found = coinsLike(coins, search, chain);
  return (
    <Sheet open wide onClose={onClose} title={title}>
      <div className="space-y-4">
        <input
          type="search"
          aria-label="Search a coin or a network"
          placeholder="Search a coin or a network"
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          className="block w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
        />
        <NetworkRow networks={networksOf(coins)} chosen={chain} onChoose={setChain} />
        {/* Always tall, so that the panel does not shrink while searching. */}
        <ul className="-mx-1 grid grid-cols-1 min-h-[65dvh] content-start gap-0.5 lg:grid-cols-2 lg:gap-x-3">
          {found.map((coin) => (
            <li key={coin.asset}>
              <CoinRow
                coin={coin}
                chosen={coin.asset === chosen}
                onPick={() => {
                  onPick(coin.asset);
                }}
              />
            </li>
          ))}
          {found.length === 0 ? <li className="px-3 py-2 text-sm text-zinc-400">No coin found.</li> : null}
        </ul>
      </div>
    </Sheet>
  );
}
