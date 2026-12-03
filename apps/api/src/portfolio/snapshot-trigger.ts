import {
  exchangeCheckJobId,
  JOB,
  refreshJobId,
  snapshotJobId,
  type ExchangeAccountRef,
  type RefreshRequest,
  type WalletJobData,
} from '@defigents/jobs';
import type { Queue } from 'bullmq';

/** Asks the worker for fresh data now, instead of waiting for the next scheduled round. */
export interface SnapshotTrigger {
  /** A snapshot of a wallet just added. */
  request(ref: WalletJobData): Promise<void>;
  /** The refresh button: balances, prices and new transactions of a workspace or wallet. */
  refresh(request: RefreshRequest): Promise<void>;
  /** An exchange account just added: the worker checks its key (Fase 8a). */
  checkExchange(ref: ExchangeAccountRef): Promise<void>;
}

export class QueueSnapshotTrigger implements SnapshotTrigger {
  readonly #queue: Queue;

  constructor(queue: Queue) {
    this.#queue = queue;
  }

  async request(ref: WalletJobData): Promise<void> {
    await this.#queue.add(JOB.snapshotWallet, ref, {
      jobId: snapshotJobId(ref.walletId),
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: true,
      // Kept, a failed job would hold the wallet's id and block its next snapshots.
      removeOnFail: true,
    });
  }

  async checkExchange(ref: ExchangeAccountRef): Promise<void> {
    await this.#queue.add(JOB.checkExchange, ref, {
      jobId: exchangeCheckJobId(ref.accountId),
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  async refresh(request: RefreshRequest): Promise<void> {
    await this.#queue.add(JOB.refreshWorkspace, request, {
      jobId: refreshJobId(request.tenantId),
      removeOnComplete: true,
      removeOnFail: true,
    });
  }
}

/** Without Valkey (tests, quick local runs) the scheduled rounds keep the data fresh. */
export const noSnapshotTrigger: SnapshotTrigger = {
  request: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
  checkExchange: () => Promise.resolve(),
};
