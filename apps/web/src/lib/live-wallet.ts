import type { PortfolioResponse, WalletLookResponse } from '@defigents/api-contract';
import { subtractDecimals } from './agents-view.ts';
import { formatAmount } from './format.ts';
import type { StatusLine, VenueMoveLine } from './venue-progress.ts';

/** More of a coin than a moment ago. */
export interface Arrival {
  readonly assetId: string;
  readonly symbol: string;
  readonly chain: string;
  /** What came in, an exact decimal. */
  readonly amount: string;
}

/** A rise under this share of the balance is interest (Aave's tokens grow at every block), not a deposit. */
const INTEREST_SHARE = 10_000;
/** Dust sent to be noticed is not announced (USD). */
const DUST_USD = 0.01;

type Seen = Pick<PortfolioResponse, 'assets' | 'byChain'>;

/** What came into a wallet between two readings of its portfolio, in the portfolio's order. */
export function arrivals(before: Seen, after: Seen): Arrival[] {
  const held = new Map(before.assets.map((a) => [a.assetId, a.amount]));
  const chains = new Map(after.byChain.map((c) => [c.chainId, c.name]));
  return after.assets.flatMap((asset) => {
    if (asset.spam) return [];
    const amount = subtractDecimals(asset.amount, held.get(asset.assetId) ?? '0');
    // The amount shown stays exact; floats only tell a deposit from interest and dust.
    const rise = Number(amount);
    const worth = asset.priceUsd === null ? null : rise * Number(asset.priceUsd);
    if (rise <= 0 || rise * INTEREST_SHARE < Number(asset.amount)) return [];
    if (worth !== null && worth < DUST_USD) return [];
    return [
      {
        assetId: asset.assetId,
        symbol: asset.symbol ?? asset.name ?? 'tokens',
        chain: chains.get(asset.chainId) ?? asset.chainId,
        amount,
      },
    ];
  });
}

/** An arrival the page tells, and the look at the chains that was the last one when it was seen. */
export interface SeenArrival extends Arrival {
  readonly look: number;
}

const idOf = (a: SeenArrival): string => `${String(a.look)}|${a.assetId}|${a.amount}`;

/**
 * What came in, one line per coin: seen first, arrived once a later look at the chains (`look`) still
 * finds it. A withdrawal from a venue already has a line of its own.
 */
export function arrivalLines(
  seenArrivals: readonly SeenArrival[],
  look: number,
  moves: readonly Pick<VenueMoveLine, 'brings'>[] = [],
): StatusLine[] {
  const told = new Set(moves.flatMap((m) => (m.brings === null ? [] : [m.brings.toLowerCase()])));
  return seenArrivals
    .filter((a) => !told.has(a.assetId.toLowerCase()))
    .map((a) => {
      const what = `${formatAmount(a.amount)} ${a.symbol}`;
      return look > a.look
        ? { id: idOf(a), state: 'done', text: `${what} arrived on ${a.chain}` }
        : { id: idOf(a), state: 'busy', text: `${what} seen on ${a.chain}: being confirmed` };
    });
}

/** What a live look asks of the page: everything again, only what prices move, or nothing. */
export type LookEffect = 'moved' | 'priced' | 'none';

export function lookEffect(before: WalletLookResponse | undefined, now: WalletLookResponse): LookEffect {
  if (now.holdings === null) return 'none';
  if (now.changed || (before !== undefined && before.holdings !== now.holdings)) return 'moved';
  // The first answer may be fresher than the page, read from the database a moment before it.
  return before?.pricedAt === now.pricedAt ? 'none' : 'priced';
}
