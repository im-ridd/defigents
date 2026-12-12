import type { WalletGroup } from '@defigents/api-contract';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';

/**
 * Which wallets a view covers (Agents 1b): one wallet, those reading one managed wallet of Agents,
 * or a group. The portfolio of the home is every wallet but those of Agents, whose value is shown
 * apart (ADR 0039).
 */
export type WalletScope =
  { readonly walletId: string } | { readonly managedWalletId: string } | { readonly group: WalletGroup };

export const PORTFOLIO_SCOPE: WalletScope = { group: 'portfolio' };

interface ScopeQuery {
  readonly walletId?: string | undefined;
  readonly managedWalletId?: string | undefined;
  readonly group?: WalletGroup | undefined;
}

/** The scope a query asks for: its wallet, else its managed wallet, else its group, else the portfolio. */
export function walletScope(query: ScopeQuery): WalletScope {
  if (query.walletId !== undefined) return { walletId: query.walletId };
  if (query.managedWalletId !== undefined) return { managedWalletId: query.managedWalletId };
  return { group: query.group ?? 'portfolio' };
}

/** One string per scope, for what is kept per view. */
export function scopeKey(scope: WalletScope): string {
  if ('walletId' in scope) return scope.walletId;
  if ('managedWalletId' in scope) return `managed:${scope.managedWalletId}`;
  return scope.group;
}

/** The wallets of Agents: those reading a managed wallet. Run under the tenant's RLS like the rest. */
const MANAGED = sql`SELECT w.id FROM wallets w WHERE w.managed_wallet_id IS NOT NULL`;

/** The SQL condition that keeps the rows of the scope, on their wallet id column. */
export function inScope(walletId: AnyColumn | SQL, scope: WalletScope): SQL {
  if ('walletId' in scope) return sql`${walletId} = ${scope.walletId}`;
  if ('managedWalletId' in scope) {
    return sql`${walletId} IN (SELECT w.id FROM wallets w WHERE w.managed_wallet_id = ${scope.managedWalletId})`;
  }
  return scope.group === 'agents' ? sql`${walletId} IN (${MANAGED})` : sql`${walletId} NOT IN (${MANAGED})`;
}

/**
 * A one-wallet scope whose wallet is not among those in view: another workspace's, or gone. A
 * managed wallet of another workspace is not checked here: RLS hides its wallets, so its view is
 * empty, and the Agents page finds it missing from the list of managed wallets.
 */
export function requireWallet(scope: WalletScope, inView: ReadonlyMap<string, unknown>): void {
  if ('walletId' in scope && !inView.has(scope.walletId)) throw new NotFoundError('Wallet not found');
}
