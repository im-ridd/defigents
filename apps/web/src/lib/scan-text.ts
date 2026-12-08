import type { WalletSummary } from '@defigents/api-contract';

/** What is still being read for one wallet, in words; undefined when nothing is. */
export function scanText(wallet: Pick<WalletSummary, 'lastSnapshotAt' | 'historyPending'>): string | undefined {
  if (wallet.lastSnapshotAt === null) return 'looking for its networks and coins';
  if (wallet.historyPending.length > 0) return `reading the history on ${wallet.historyPending.join(', ')}`;
  return undefined;
}

/** The notice under the header while wallets are being read: one wallet by name, several by count. */
export function scanNotice(
  scanning: readonly { readonly label: string; readonly doing: string }[],
): string | undefined {
  const [first] = scanning;
  if (first === undefined) return undefined;
  if (scanning.length === 1) return `Reading ${first.label}: ${first.doing}…`;
  return `Reading ${String(scanning.length)} wallets…`;
}
