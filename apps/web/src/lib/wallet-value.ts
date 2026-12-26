import type { PortfolioResponse, TradeHistoryResponse, VenueAccountResponse } from '@defigents/api-contract';
import { sumDecimals } from './agents.ts';
import { totalPnl } from './position.ts';

/**
 * The two sides of a managed wallet as its page shows them (3-10d): what it holds on chain, and its
 * accounts on the perp venues. Figures for display only, in JS numbers like the other estimates of
 * the page: the API keeps the exact amounts.
 */

/** What an account on a venue is worth: the perp side (open PnL included) and USDC on its spot side. */
export function perpValue(account: Pick<VenueAccountResponse, 'equity' | 'spotUsdc'>): number {
  return Number(account.equity) + Number(account.spotUsdc);
}

/** The wallet's value in dollars: on chain plus the perp accounts once they are known, else null. */
export function walletTotal(spotUsd: string | undefined, perp: number | null | undefined): string | null {
  if (spotUsd === undefined) return null;
  if (perp === undefined) return null;
  return String(Number(spotUsd) + (perp ?? 0));
}

type NotedAccount = Pick<VenueAccountResponse, 'equity' | 'spotUsdc' | 'positions' | 'trading'>;

/** The line under the value of the perp accounts: their positions and their PnL, or why there are none. */
function perpNote(accounts: readonly NotedAccount[]): { text: string; pnl: number | null } {
  const positions = accounts.flatMap((a) => a.positions);
  if (positions.length > 0) {
    return {
      text: `${String(positions.length)} position${positions.length === 1 ? '' : 's'}`,
      pnl: totalPnl(positions),
    };
  }
  const funded = accounts.filter((a) => perpValue(a) > 0);
  if (funded.length === 0) return { text: 'Not funded yet', pnl: null };
  if (funded.every((a) => a.trading !== 'enabled')) return { text: 'Trading off', pnl: null };
  return { text: 'No positions', pnl: null };
}

/** The perp accounts of a wallet in one figure and one line. */
export interface PerpSummary {
  /** In dollars; undefined while one is being read, null when none can be. */
  readonly value: number | null | undefined;
  readonly text: string;
  readonly pnl: number | null;
}

/** Every venue's account added up; one that cannot be read is named and left out. */
export function perpSummary(
  accounts: readonly { readonly venue: string; readonly account: ApiDataLike<NotedAccount> }[],
): PerpSummary {
  const read = accounts.flatMap(({ account }) => (account.data ? [account.data] : []));
  const missing = accounts.filter(({ account }) => account.data === undefined);
  if (missing.some(({ account }) => account.error === undefined)) {
    return { value: undefined, text: 'Reading…', pnl: null };
  }
  if (read.length === 0) return { value: null, text: 'Not read', pnl: null };
  const value = read.reduce((sum, account) => sum + perpValue(account), 0);
  if (missing.length > 0) return { value, text: `${missing.map((m) => m.venue).join(', ')} not read`, pnl: null };
  return { value, ...perpNote(read) };
}

/** The accounts with something in them before the empty ones, otherwise in the order given. */
export function fundedFirst<T extends { readonly summary: Pick<PerpSummary, 'value'> }>(venues: readonly T[]): T[] {
  const funded = ({ summary }: T): boolean => (summary.value ?? 0) > 0;
  return [...venues.filter(funded), ...venues.filter((v) => !funded(v))];
}

/**
 * A perp account's profit in dollars (3-10f): what the closed positions made after fees and
 * funding, plus the PnL of those still open. Undefined while either is read; null without them.
 */
export function perpProfitUsd(
  history: ApiDataLike<Pick<TradeHistoryResponse, 'totals'>>,
  account: ApiDataLike<Pick<VenueAccountResponse, 'positions'>>,
): number | null | undefined {
  if (history.data && account.data) return Number(history.data.totals.net) + totalPnl(account.data.positions);
  return history.error === undefined && account.error === undefined ? undefined : null;
}

/** The profits of every venue's account: the ones not known (null) are left out, undefined while one is read. */
export function perpProfits(profits: readonly (number | null | undefined)[]): number | null | undefined {
  if (profits.includes(undefined)) return undefined;
  const known = profits.filter((p) => typeof p === 'number');
  return known.length === 0 ? null : known.reduce((sum, p) => sum + p, 0);
}

/** What the figures of this page need of a loaded answer. */
interface ApiDataLike<T> {
  readonly data: T | undefined;
  readonly error: unknown;
}

/** The whole value of the wallets in view with their venue accounts (3-10f), in dollars. */
export function withVenues(portfolio: Pick<PortfolioResponse, 'totalUsd' | 'venues'>): string {
  return sumDecimals([portfolio.totalUsd, ...portfolio.venues.map((v) => v.valueUsd)]);
}
