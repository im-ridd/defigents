import {
  AGENTS_JOB,
  broadcastTransferResult,
  prepareTransferResult,
  TRACK_TRANSFER_OPTIONS,
  trackTransferJobId,
  type BroadcastTransferData,
  type BroadcastTransferResult,
  type PrepareTransferData,
  type PrepareTransferResult,
  type PrepareVenueDepositData,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { TransfersUnavailableError } from '../errors.ts';

/**
 * The chains as the API reaches them for transfers (Agents 2, ADR 0016): through the worker, which
 * holds the RPC keys. It builds and simulates, broadcasts, then follows what was sent.
 */
export interface TransferNetwork {
  /** Throws `TransfersUnavailableError` when the worker does not answer. */
  prepare(data: PrepareTransferData): Promise<PrepareTransferResult>;
  /** The same for a deposit that is a call to a venue's program (Agents 8-3). */
  prepareDeposit(data: PrepareVenueDepositData): Promise<PrepareTransferResult>;
  /** `undefined` when the outcome is unknown (no answer in time): the bytes may have gone out. */
  broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined>;
  /** Starts following a sent operation until it is final. */
  track(tenantId: string, operationId: string): Promise<void>;
}

/** Building means several RPC calls and a simulation; the user waits on the dialog. */
const TIMEOUT_MS = 20_000;
/** Results stay a few minutes in Valkey, long enough for `waitUntilFinished` to read them. */
const KEEP = { age: 300 } as const;
const FIRST_LOOK_MS = 5000;

/** One request to the worker, answered while the user waits; a timeout or a failed job throws. */
export async function askWorker(queue: Queue, events: QueueEvents, job: string, data: object): Promise<unknown> {
  const added = await queue.add(job, data, { attempts: 1, removeOnComplete: KEEP, removeOnFail: KEEP });
  return added.waitUntilFinished(events, TIMEOUT_MS);
}

export class QueueTransferNetwork implements TransferNetwork {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  #ask(job: string, data: object): Promise<unknown> {
    return askWorker(this.#queue, this.#events, job, data);
  }

  prepare(data: PrepareTransferData): Promise<PrepareTransferResult> {
    return this.#prepared(AGENTS_JOB.prepareTransfer, data);
  }

  prepareDeposit(data: PrepareVenueDepositData): Promise<PrepareTransferResult> {
    return this.#prepared(AGENTS_JOB.prepareVenueDeposit, data);
  }

  async #prepared(job: string, data: object): Promise<PrepareTransferResult> {
    try {
      return prepareTransferResult.parse(await this.#ask(job, data));
    } catch (error) {
      throw new TransfersUnavailableError(undefined, { cause: error });
    }
  }

  async broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined> {
    try {
      return broadcastTransferResult.parse(await this.#ask(AGENTS_JOB.broadcastTransfer, data));
    } catch {
      return undefined;
    }
  }

  async track(tenantId: string, operationId: string): Promise<void> {
    await this.#queue.add(
      AGENTS_JOB.trackTransfer,
      { tenantId, operationId, round: 0 },
      { ...TRACK_TRANSFER_OPTIONS, jobId: trackTransferJobId(operationId, 0), delay: FIRST_LOOK_MS },
    );
  }
}

/** Without Valkey (tests, quick local runs) no chain can be reached. */
export const noTransferNetwork: TransferNetwork = {
  prepare: () => Promise.reject(new TransfersUnavailableError()),
  prepareDeposit: () => Promise.reject(new TransfersUnavailableError()),
  broadcast: () => Promise.resolve(undefined),
  track: () => Promise.resolve(),
};
