import { z } from 'zod';

/**
 * Contract of the background jobs (ADR 0008): the worker consumes them, the API may produce
 * `snapshot-wallet` right after a wallet is added, so the user does not wait for the next round.
 */
export const PORTFOLIO_QUEUE = 'portfolio';

export const JOB = {
  planSnapshots: 'plan-snapshots',
  snapshotWallet: 'snapshot-wallet',
  refreshPrices: 'refresh-prices',
} as const;

export const walletRefSchema = z.object({ tenantId: z.uuid(), walletId: z.uuid() });
export type WalletJobData = z.infer<typeof walletRefSchema>;

/** One pending snapshot per wallet: a second request while the first waits is ignored. */
export function snapshotJobId(walletId: string): string {
  return `snapshot-${walletId}`;
}
