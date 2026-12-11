import type { OperatorScansResponse, ScanChainState } from '@defigents/api-contract';

/** One row of `app.operator_scans()`: a wallet and one network it is active on (none: nulls). */
export interface ScanRow {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly ownerName: string | null;
  readonly walletId: string;
  readonly walletLabel: string;
  readonly family: string;
  readonly managed: boolean;
  readonly walletCreatedAt: Date;
  readonly chainsCheckedAt: Date | null;
  readonly lastSnapshotAt: Date | null;
  readonly chainId: string | null;
  readonly chainName: string | null;
  readonly historyComplete: boolean | null;
  readonly historyError: string | null;
  readonly historyUpdatedAt: Date | null;
  readonly historySyncedAt: Date | null;
  readonly transactions: number;
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

/** A history step comes within this long of the networks being found (the plan runs every 15 minutes). */
const FIRST_STEP_MS = 3_600_000;

/**
 * Where a network's history stands: its first step still to come (or none ever: a network without
 * history), failing on its last step, still going back, or read whole.
 */
export function chainState(
  row: Pick<ScanRow, 'historyComplete' | 'historyError' | 'chainsCheckedAt'>,
  now: number,
): ScanChainState {
  if (row.historyComplete === null) {
    const found = row.chainsCheckedAt?.getTime();
    return found === undefined || now - found < FIRST_STEP_MS ? 'not-started' : 'none';
  }
  if (row.historyError !== null) return 'failing';
  return row.historyComplete ? 'complete' : 'reading';
}

/** The rows of the definer function, one wallet each with its networks (ADR 0031). Pure. */
export function operatorScans(rows: readonly ScanRow[], now: number): OperatorScansResponse {
  const wallets = new Map<string, OperatorScansResponse['wallets'][number]>();
  for (const row of rows) {
    let wallet = wallets.get(row.walletId);
    if (!wallet) {
      wallet = {
        id: row.walletId,
        workspaceId: row.tenantId,
        workspace: row.tenantName,
        owner: row.ownerName,
        label: row.walletLabel,
        family: row.family,
        managed: row.managed,
        createdAt: row.walletCreatedAt.toISOString(),
        chainsCheckedAt: iso(row.chainsCheckedAt),
        lastSnapshotAt: iso(row.lastSnapshotAt),
        chains: [],
      };
      wallets.set(row.walletId, wallet);
    }
    if (row.chainId === null) continue;
    wallet.chains.push({
      chainId: row.chainId,
      name: row.chainName ?? row.chainId,
      state: chainState(row, now),
      error: row.historyError,
      updatedAt: iso(row.historyUpdatedAt),
      syncedAt: iso(row.historySyncedAt),
      transactions: row.transactions,
    });
  }
  return { wallets: [...wallets.values()] };
}
