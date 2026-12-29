'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { ChainDot } from '@/components/agents/look.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { cn } from '@/components/ui.tsx';
import { coinsLike, firstNetworks, networksOf } from '@/lib/deposit-swap.ts';
import { CoinMark } from './coin-box.tsx';

function NetworkButton({
  chosen,
  onChoose,
  children,
}: Readonly<{ chosen: boolean; onChoose: () => void; children: ReactNode }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onChoose}
      className={cn(
        'flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition',
        chosen
          ? 'border-emerald-400/60 bg-emerald-400/10 text-zinc-50'
          : 'border-white/10 bg-white/5 text-zinc-300 hover:border-white/25',
      )}
    >
      {children}
    </button>
  );
}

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
  const [everyNetwork, setEveryNetwork] = useState(false);
  const networks = networksOf(coins);
  const searching = search.trim() !== '';
  const shown = everyNetwork ? networks : firstNetworks(networks, chain);
  const found = coinsLike(coins, search, chain);
  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="space-y-4">
        <input
          type="search"
          aria-label="Search a coin or a network"
          placeholder="Search a coin or a network"
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setEveryNetwork(false);
          }}
          className="block w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
        />
        <div role="group" aria-label="Network" className="flex flex-wrap gap-2">
          <NetworkButton
            chosen={chain === null}
            onChoose={() => {
              setChain(null);
            }}
          >
            All networks
          </NetworkButton>
          {shown.map((known) => (
            <NetworkButton
              key={known.chain}
              chosen={chain === known.chain}
              onChoose={() => {
                setChain(known.chain);
                // Its coins are what comes next: the long list of networks would hide them.
                setEveryNetwork(false);
              }}
            >
              <ChainDot chainId={known.chain} name={known.network} />
              {known.network}
            </NetworkButton>
          ))}
          {searching || shown.length === networks.length ? null : (
            <button
              type="button"
              onClick={() => {
                setEveryNetwork(true);
              }}
              className="px-2 py-1.5 text-sm font-medium text-emerald-300 hover:text-emerald-200"
            >
              More ({networks.length - shown.length})
            </button>
          )}
        </div>
        {/* Always tall, so that the panel does not shrink while searching. */}
        <ul className="-mx-1 min-h-[65dvh] space-y-0.5">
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
