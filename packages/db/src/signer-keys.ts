import { and, eq, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { managedKeys, signerPlatform } from './schema/index.ts';

/**
 * Data access of the signer (ADR 0039, 0041). Every function needs a connection as the signer's own
 * role (`defigents_signer`): the app role has no privilege on these tables. Values are already
 * sealed by the signer; nothing here ever sees a key in clear.
 */

/** The platform key's stored record: salt, KDF parameters (validated by the signer) and check value. */
export interface SignerPlatformRecord {
  salt: string;
  kdf: unknown;
  checkValue: string;
}

export interface ManagedKeyRecord {
  tenantId: string;
  walletId: string;
  /** Data key sealed with the platform key. */
  dek: string;
  /** Wallet secret sealed with the data key. */
  secret: string;
}

export async function readSignerPlatform(db: Database): Promise<SignerPlatformRecord | undefined> {
  const [row] = await db
    .select({ salt: signerPlatform.salt, kdf: signerPlatform.kdf, checkValue: signerPlatform.checkValue })
    .from(signerPlatform);
  return row;
}

/** First start only: false when the platform key already exists (it is never overwritten here). */
export async function createSignerPlatform(db: Database, record: SignerPlatformRecord): Promise<boolean> {
  const rows = await db
    .insert(signerPlatform)
    .values({ salt: record.salt, kdf: record.kdf, checkValue: record.checkValue })
    .onConflictDoNothing()
    .returning({ id: signerPlatform.id });
  return rows.length === 1;
}

/** Stores a wallet's sealed key; the wallet must exist in the same workspace (foreign key). */
export async function insertManagedKey(db: Database, record: ManagedKeyRecord): Promise<void> {
  await db.insert(managedKeys).values(record);
}

export async function readManagedKey(
  db: Database,
  tenantId: string,
  walletId: string,
): Promise<Pick<ManagedKeyRecord, 'dek' | 'secret'> | undefined> {
  const [row] = await db
    .select({ dek: managedKeys.dek, secret: managedKeys.secret })
    .from(managedKeys)
    .where(and(eq(managedKeys.tenantId, tenantId), eq(managedKeys.walletId, walletId)));
  return row;
}

export async function deleteManagedKey(db: Database, tenantId: string, walletId: string): Promise<boolean> {
  const rows = await db
    .delete(managedKeys)
    .where(and(eq(managedKeys.tenantId, tenantId), eq(managedKeys.walletId, walletId)))
    .returning({ walletId: managedKeys.walletId });
  return rows.length === 1;
}

/**
 * Passphrase change (ADR 0041): every data key sealed again with the new platform key and the new
 * platform record, in one transaction. The key table is locked against writes meanwhile, so no
 * wallet created during the change keeps a data key sealed with the old platform key.
 * `rewrap` receives each stored record and returns its data key sealed with the new key.
 */
export async function rotateSignerPlatform(
  db: Database,
  record: SignerPlatformRecord,
  rewrap: (key: Pick<ManagedKeyRecord, 'tenantId' | 'walletId' | 'dek'>) => string,
): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE managed_keys IN EXCLUSIVE MODE`);
    const keys = await tx
      .select({ tenantId: managedKeys.tenantId, walletId: managedKeys.walletId, dek: managedKeys.dek })
      .from(managedKeys);
    for (const key of keys) {
      await tx
        .update(managedKeys)
        .set({ dek: rewrap(key), updatedAt: new Date() })
        .where(eq(managedKeys.walletId, key.walletId));
    }
    const updated = await tx
      .update(signerPlatform)
      .set({ salt: record.salt, kdf: record.kdf, checkValue: record.checkValue, updatedAt: new Date() })
      .returning({ id: signerPlatform.id });
    if (updated.length !== 1) throw new Error('the platform key does not exist yet');
    return keys.length;
  });
}
