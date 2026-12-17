import type { PortfolioResponse, TradeHistoryResponse, VenueAccountResponse } from '@defigents/api-contract';
import { sumDecimals } from './agents.ts';
import { totalPnl } from './position.ts';

/**
 * The two accounts of a managed wallet as its page shows them (3-10d): what it holds on chain, and
 * its Hyperliquid account. Figures for display only, in JS numbers like the other estimates of the
 * page: the API keeps the exact amounts.
 */

/** What the Hyperliquid account is worth: the perp side (open PnL included) and USDC on its spot side. */
export function perpValue(account: Pick<VenueAccountResponse, 'equity' | 'spotUsdc'>): number {
  return Number(account.equity) + Number(account.spotUsdc);
}

/** The wallet's value in dollars: on chain plus the perp account once it is known, else null. */
export function walletTotal(spotUsd: string | undefined, perp: number | null | undefined): string | null {
  if (spotUsd === undefined) return null;
  if (perp === undefined) return null;
  return String(Number(spotUsd) + (perp ?? 0));
}

/** The line under the perp account's value: its positions and their PnL, or why there are none. */
export function perpNote(account: Pick<VenueAccountResponse, 'equity' | 'spotUsdc' | 'positions' | 'trading'>): {
  text: string;
  pnl: number | null;
} {
  const count = account.positions.length;
  if (count > 0) {
    return { text: `${String(count)} position${count === 1 ? '' : 's'}`, pnl: totalPnl(account.positions) };
  }
  if (perpValue(account) <= 0) return { text: 'Not funded yet', pnl: null };
  if (account.trading !== 'enabled') return { text: 'Trading off', pnl: null };
  return { text: 'No positions', pnl: null };
}

/**
 * The perp account's profit in dollars (3-10f): what the closed positions made after fees and
 * funding, plus the PnL of those still open. Undefined while either is read; null without them.
 */
export function perpProfitUsd(
  history: ApiDataLike<Pick<TradeHistoryResponse, 'totals'>>,
  account: ApiDataLike<Pick<VenueAccountResponse, 'positions'>>,
): number | null | undefined {
  if (history.data && account.data) return Number(history.data.totals.net) + totalPnl(account.data.positions);
  return history.error === undefined && account.error === undefined ? undefined : null;
}

/** What `perpProfitUsd` needs of a loaded answer. */
interface ApiDataLike<T> {
  readonly data: T | undefined;
  readonly error: unknown;
}

/** The whole value of the wallets in view with their venue accounts (3-10f), in dollars. */
export function withVenues(portfolio: Pick<PortfolioResponse, 'totalUsd' | 'venues'>): string {
  return sumDecimals([portfolio.totalUsd, ...portfolio.venues.map((v) => v.valueUsd)]);
}
