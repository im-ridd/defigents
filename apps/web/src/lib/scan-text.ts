import type { WalletSummary } from '@defigents/api-contract';

/** What is still being read for one wallet, in words; undefined when nothing is. */
export function scanText(wallet: Pick<WalletSummary, 'lastSnapshotAt' | 'historyPending'>): string | undefined {
  if (wallet.lastSnapshotAt === null) return 'looking for its networks and coins';
  if (wallet.historyPending.length > 0) return `reading the history on ${wallet.historyPending.join(', ')}`;
  return undefined;
}
