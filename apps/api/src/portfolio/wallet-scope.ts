import type { WalletGroup } from '@defigents/api-contract';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';

/**
 * Which wallets a view covers (Agents 1b): one wallet, or a group. The portfolio of the home is
 * every wallet but those of Agents, whose value is shown apart (ADR 0039).
 */
export type WalletScope = { readonly walletId: string } | { readonly group: WalletGroup };

export const PORTFOLIO_SCOPE: WalletScope = { group: 'portfolio' };

/** The scope a query asks for: its wallet when given, else its group, else the portfolio. */
export function walletScope(query: { walletId?: string | undefined; group?: WalletGroup | undefined }): WalletScope {
  return query.walletId === undefined ? { group: query.group ?? 'portfolio' } : { walletId: query.walletId };
}

/** One string per scope, for what is kept per view. */
export function scopeKey(scope: WalletScope): string {
  return 'walletId' in scope ? scope.walletId : scope.group;
}

/** The wallets of Agents: those reading a managed wallet. Run under the tenant's RLS like the rest. */
const MANAGED = sql`SELECT w.id FROM wallets w WHERE w.managed_wallet_id IS NOT NULL`;

/** The SQL condition that keeps the rows of the scope, on their wallet id column. */
export function inScope(walletId: AnyColumn | SQL, scope: WalletScope): SQL {
  if ('walletId' in scope) return sql`${walletId} = ${scope.walletId}`;
  return scope.group === 'agents' ? sql`${walletId} IN (${MANAGED})` : sql`${walletId} NOT IN (${MANAGED})`;
}

/** A one-wallet scope whose wallet is not among those in view: another workspace's, or gone. */
export function requireWallet(scope: WalletScope, inView: ReadonlyMap<string, unknown>): void {
  if ('walletId' in scope && !inView.has(scope.walletId)) throw new NotFoundError('Wallet not found');
}
