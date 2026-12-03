import { CEX_NAMESPACE, cexChainId, cexWalletAddress, isExchangeId, type ExchangeId } from '@defigents/core';
import { recordAudit, schema, withTenant, type Database } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import type { WalletRef } from './store.ts';

const { exchangeAccounts, walletChains, wallets } = schema;

export interface StoredExchangeAccount {
  readonly tenantId: string;
  readonly id: string;
  readonly exchange: ExchangeId;
  readonly label: string;
  /** Sealed box (ADR 0027); empty once the key was refused. */
  readonly credentials: string;
  readonly status: string;
  readonly walletId: string | null;
}

export interface ExchangeCheck {
  readonly status: 'ok' | 'refused' | 'error';
  readonly permissions: { read: boolean; trade: boolean; withdraw: boolean } | null;
  readonly detail: string | null;
}

/** Exchange accounts as the worker needs them (Fase 8a): always inside the tenant (RLS). */
export interface ExchangeStore {
  account(tenantId: string, accountId: string): Promise<StoredExchangeAccount | undefined>;
  accountOfWallet(ref: WalletRef): Promise<StoredExchangeAccount | undefined>;
  /** Saves the check; a refused key's credentials are erased. */
  saveCheck(account: StoredExchangeAccount, check: ExchangeCheck, at: Date): Promise<void>;
  /** The account's wallet, created the first time its key is accepted. */
  ensureWallet(account: StoredExchangeAccount): Promise<string>;
}

type Row = typeof exchangeAccounts.$inferSelect;

function stored(row: Row | undefined): StoredExchangeAccount | undefined {
  if (!row || !isExchangeId(row.exchange)) return undefined;
  return {
    tenantId: row.tenantId,
    id: row.id,
    exchange: row.exchange,
    label: row.label,
    credentials: row.credentials,
    status: row.status,
    walletId: row.walletId,
  };
}

export class PostgresExchangeStore implements ExchangeStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async account(tenantId: string, accountId: string): Promise<StoredExchangeAccount | undefined> {
    const [row] = await withTenant(this.#db, { tenantId }, (tx) =>
      tx.select().from(exchangeAccounts).where(eq(exchangeAccounts.id, accountId)),
    );
    return stored(row);
  }

  async accountOfWallet(ref: WalletRef): Promise<StoredExchangeAccount | undefined> {
    const [row] = await withTenant(this.#db, { tenantId: ref.tenantId }, (tx) =>
      tx.select().from(exchangeAccounts).where(eq(exchangeAccounts.walletId, ref.walletId)),
    );
    return stored(row);
  }

  async saveCheck(account: StoredExchangeAccount, check: ExchangeCheck, at: Date): Promise<void> {
    await withTenant(this.#db, { tenantId: account.tenantId }, (tx) =>
      tx
        .update(exchangeAccounts)
        .set({
          status: check.status,
          permissions: check.permissions,
          statusDetail: check.detail,
          checkedAt: at,
          updatedAt: at,
          ...(check.status === 'refused' ? { credentials: '' } : {}),
        })
        .where(and(eq(exchangeAccounts.id, account.id), eq(exchangeAccounts.tenantId, account.tenantId))),
    );
  }

  async ensureWallet(account: StoredExchangeAccount): Promise<string> {
    if (account.walletId) return account.walletId;
    const ctx = { tenantId: account.tenantId };
    return withTenant(this.#db, ctx, async (tx) => {
      const [wallet] = await tx
        .insert(wallets)
        .values({
          tenantId: account.tenantId,
          namespace: CEX_NAMESPACE,
          address: cexWalletAddress(account.exchange, account.id),
          label: account.label,
        })
        .returning({ id: wallets.id });
      if (!wallet) throw new Error('exchange wallet insert returned no row');
      // Its only "chain" is the exchange itself: no discovery to do.
      await tx
        .insert(walletChains)
        .values({
          tenantId: account.tenantId,
          walletId: wallet.id,
          chainId: cexChainId(account.exchange),
          source: 'exchange',
        })
        .onConflictDoNothing();
      await tx.update(exchangeAccounts).set({ walletId: wallet.id }).where(eq(exchangeAccounts.id, account.id));
      await recordAudit(tx, ctx, { action: 'wallet.added', target: wallet.id, data: { family: CEX_NAMESPACE } });
      return wallet.id;
    });
  }
}
