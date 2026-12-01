import { JOB, snapshotJobId, type WalletJobData } from '@defigents/jobs';
import type { Queue } from 'bullmq';

/** Asks the worker for a snapshot now, instead of waiting for the next scheduled round. */
export interface SnapshotTrigger {
  request(ref: WalletJobData): Promise<void>;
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
}

/** Without Valkey (tests, quick local runs) the scheduled round picks new wallets up. */
export const noSnapshotTrigger: SnapshotTrigger = { request: () => Promise.resolve() };
