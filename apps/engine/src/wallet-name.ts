import { schema, type Transaction } from '@defigents/db';
import { eq } from 'drizzle-orm';
import type { WalletRef } from './store.ts';

/** The name the user gave the wallet, for alerts. */
export async function walletName(tx: Transaction, ref: WalletRef): Promise<string> {
  const { managedWallets } = schema;
  const [wallet] = await tx
    .select({ name: managedWallets.name })
    .from(managedWallets)
    .where(eq(managedWallets.id, ref.walletId));
  return wallet?.name ?? 'Managed wallet';
}
