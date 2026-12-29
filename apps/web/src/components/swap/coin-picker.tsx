'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { canSwap, coinsLike, contractOf, hasNamesake, networksOf, type SwapSide } from '@/lib/deposit-swap.ts';
import { shortAddress } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { CoinMark } from './coin-box.tsx';
import { NetworkRow } from './network-row.tsx';
import { useTokenSearch, type FoundTokens } from './use-token-search.ts';

function shortContract(asset: string): string {
  const contract = contractOf(asset);
  return contract === null ? 'the network’s own coin' : shortAddress(contract);
}

const LIST = '-mx-1 grid grid-cols-1 content-start gap-0.5 lg:grid-cols-2 lg:gap-x-3';

function CoinRow({
  coin,
  about,
  note,
  chosen,
  busy = false,
  onPick,
}: Readonly<{
  coin: DepositSwapCoinView;
  /** What else tells it apart: its full name and contract. */
  about?: string;
  /** What to be careful of. */
  note?: string | null;
  chosen: boolean;
  busy?: boolean;
  onPick: () => void;
}>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      aria-busy={busy}
      disabled={busy}
      onClick={onPick}
      className={cn(
        'flex w-full items-center gap-4 rounded-xl px-3 py-2.5 text-left transition',
        chosen ? 'bg-emerald-400/10' : 'hover:bg-white/5',
        busy && 'animate-pulse',
      )}
    >
      <CoinMark coin={coin} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-medium text-zinc-100">{coin.symbol}</span>
          {note ? <span className="shrink-0 text-xs text-amber-300">{note}</span> : null}
        </span>
        <span className="block truncate text-xs text-zinc-400">on {coin.network}</span>
        {about === undefined ? null : <span className="block truncate text-xs text-zinc-500">{about}</span>}
      </span>
      {chosen ? (
        <span aria-hidden className="text-emerald-300">
          ✓
        </span>
      ) : null}
    </button>
  );
}

/** What sets a token found by searching apart from the ones people know. */
function noteOf(token: DepositSwapCoinView, coins: readonly DepositSwapCoinView[]): string | null {
  if (!token.verified) return 'Not verified';
  return hasNamesake(token, coins) ? 'Not the one above' : null;
}

/** The tokens that are not in the list, as they are found; the one picked joins the coins of the page. */
function MoreTokens({
  found: { tokens, searching, error },
  coins,
  nothing,
  onAdded,
}: Readonly<{
  found: FoundTokens;
  /** Those of the list, to tell their namesakes. */
  coins: readonly DepositSwapCoinView[];
  /** What to say when there is none; null when the list above has something. */
  nothing: string | null;
  onAdded: (coin: DepositSwapCoinView) => void;
}>): JSX.Element | null {
  const [adding, setAdding] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>();
  const add = async (asset: string): Promise<void> => {
    setAdding(asset);
    setFailure(undefined);
    try {
      onAdded(await api.keepSwapToken({ asset }));
    } catch (problem) {
      setFailure(problem);
    } finally {
      setAdding(null);
    }
  };
  const problem = failure ?? error;
  if (problem !== undefined) return <Alert tone="error">{errorMessage(problem)}</Alert>;
  if (searching) return <p className="px-2 text-sm text-zinc-400">Searching more tokens…</p>;
  if (!tokens || tokens.length === 0) {
    return nothing === null ? null : <p className="px-2 text-sm text-zinc-400">{nothing}</p>;
  }
  return (
    <section aria-label="More tokens" className="space-y-1">
      <h3 className="px-2 text-xs font-medium text-zinc-400">More tokens</h3>
      <ul className={LIST}>
        {tokens.map((token) => (
          <li key={token.asset}>
            <CoinRow
              coin={token}
              about={[token.fullName, shortContract(token.asset)].filter(Boolean).join(' · ')}
              note={noteOf(token, coins)}
              chosen={false}
              busy={adding === token.asset}
              onPick={() => {
                void add(token.asset);
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

const TITLES: Readonly<Record<SwapSide, string>> = {
  sell: 'What do you send?',
  buy: 'What do you want to receive?',
};

/** Why nothing is shown. `there` are the coins searched that are in the list, but not for this swap. */
function nothingFound(side: SwapSide, there: readonly DepositSwapCoinView[], other: DepositSwapCoinView): string {
  if (there.length === 0) {
    return side === 'sell' ? 'No coin found.' : 'No coin found. A token can also be searched by its contract.';
  }
  if (there.every((coin) => coin.deliveredBy.length === 0)) return 'Nobody swaps this coin right now.';
  return side === 'sell'
    ? 'This coin can only be received for now, not sent.'
    : `Nobody swaps ${other.symbol} on ${other.network} for this coin right now.`;
}

const NO_TOKENS: FoundTokens = { tokens: undefined, everywhere: [], searching: false, error: undefined };

/**
 * Which coin, on which network: searched by name, or narrowed to one network. Only coins that can be swapped are
 * there: the ones a service takes to send, and to receive those it delivers for the coin sent.
 */
export function CoinPicker({
  side,
  coins,
  chosen,
  other,
  onPick,
  onAdded,
  onClose,
}: Readonly<{
  side: SwapSide;
  coins: readonly DepositSwapCoinView[];
  /** The coin of this side now. */
  chosen: string;
  /** The coin of the other side. */
  other: DepositSwapCoinView;
  onPick: (asset: string) => void;
  /** A token that was not among the coins, picked. */
  onAdded: (coin: DepositSwapCoinView) => void;
  onClose: () => void;
}>): JSX.Element {
  const [search, setSearch] = useState('');
  const [chain, setChain] = useState<string | null>(null);
  const searched = useTokenSearch(side === 'buy' ? search : '', chain);
  const fits = (coin: DepositSwapCoinView): boolean =>
    side === 'sell' ? coin.takenBy.length > 0 : canSwap(other, coin);
  const more: FoundTokens =
    side === 'sell'
      ? NO_TOKENS
      : { ...searched, tokens: searched.tokens?.filter(fits), everywhere: searched.everywhere.filter(fits) };
  const usable = coins.filter(fits);
  const like = coinsLike(usable, search);
  const found = like.filter((coin) => chain === null || coin.chain === chain);
  const shown = new Set([...like, ...more.everywhere].map((coin) => coin.chain));
  const networks = networksOf([...usable, ...more.everywhere]).filter((n) => n.chain === chain || shown.has(n.chain));
  const there = coinsLike(coins, search).filter((coin) => chain === null || coin.chain === chain);
  const nothing = found.length === 0 ? nothingFound(side, there, other) : null;
  return (
    <Sheet open wide onClose={onClose} title={TITLES[side]}>
      <div className="space-y-4">
        <input
          type="search"
          aria-label="Search a coin or a network"
          placeholder={side === 'buy' ? 'Search a coin, a network or a contract' : 'Search a coin or a network'}
          autoComplete="off"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          className="block w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
        />
        <NetworkRow networks={networks} chosen={chain} onChoose={setChain} />
        {/* Always tall, so that the panel does not shrink while searching. */}
        <div className="min-h-[65dvh] space-y-4">
          {found.length === 0 ? null : (
            <ul className={LIST}>
              {found.map((coin) => (
                <li key={coin.asset}>
                  <CoinRow
                    coin={coin}
                    {...(hasNamesake(coin, usable) ? { about: shortContract(coin.asset) } : {})}
                    chosen={coin.asset === chosen}
                    onPick={() => {
                      onPick(coin.asset);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
          <MoreTokens found={more} coins={usable} nothing={nothing} onAdded={onAdded} />
        </div>
      </div>
    </Sheet>
  );
}
