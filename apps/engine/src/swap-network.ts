import {
  AGENTS_JOB,
  broadcastTransferResult,
  chainTransactionStatusResult,
  prepareOwnStepResult,
  prepareSwapResult,
  quoteSwapResult,
  readHoldingsResult,
  type BroadcastTransferData,
  type BroadcastTransferResult,
  type BalancesChangedData,
  type ChainTransactionStatusData,
  type ChainTransactionStatusResult,
  type PrepareOwnStepData,
  type PrepareOwnStepResult,
  type PrepareSwapData,
  type PrepareSwapResult,
  type QuoteSwapData,
  type QuoteSwapResult,
  type ReadHoldingsData,
  type ReadHoldingsResult,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';

/**
 * The chains as the engine reaches them for swaps (Agents 3-8b): through the worker, which holds
 * the keys of the routes and of the RPCs. It builds and simulates, broadcasts and looks up; it never
 * signs.
 */
export interface SwapNetwork {
  /** The best route now (for an armed order without a fast price); `undefined` when the worker does not answer. */
  quote(data: QuoteSwapData): Promise<QuoteSwapResult | undefined>;
  /** Throws `SwapNetworkUnavailableError` when the worker does not answer: the swap waits. */
  prepare(data: PrepareSwapData): Promise<PrepareSwapResult>;
  /** `undefined` when the outcome is unknown: the bytes may have gone out, the hash tells later. */
  broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined>;
  /** `undefined` when the worker does not answer: asked again next round. */
  status(data: ChainTransactionStatusData): Promise<ChainTransactionStatusResult | undefined>;
  /** A swap moved the workspace's balances: the worker reads its wallets again (nothing waits for it). */
  balancesChanged(data: BalancesChangedData): Promise<void>;
}

/** The same for the swaps through deposit addresses of ours (ADR 0063). */
export interface OwnSwapNetwork extends Pick<SwapNetwork, 'broadcast' | 'status'> {
  /** What an address holds. Throws `SwapNetworkUnavailableError` when nobody could read it. */
  holdings(data: ReadHoldingsData): Promise<ReadHoldingsResult>;
  /** The next transaction towards a step. Throws the same way. */
  prepareOwn(data: PrepareOwnStepData): Promise<PrepareOwnStepResult>;
}

export class SwapNetworkUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SwapNetworkUnavailableError';
  }
}

/** Several quotes, then a build and a simulation per route tried. */
const PREPARE_TIMEOUT_MS = 45_000;
const TIMEOUT_MS = 20_000;
/** Results stay a few minutes in Valkey, long enough for `waitUntilFinished` to read them. */
const KEEP = { age: 300 } as const;

export class QueueSwapNetwork implements SwapNetwork, OwnSwapNetwork {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async #ask(job: string, data: object, timeoutMs: number): Promise<unknown> {
    const added = await this.#queue.add(job, data, { attempts: 1, removeOnComplete: KEEP, removeOnFail: KEEP });
    return added.waitUntilFinished(this.#events, timeoutMs);
  }

  async quote(data: QuoteSwapData): Promise<QuoteSwapResult | undefined> {
    try {
      return quoteSwapResult.parse(await this.#ask(AGENTS_JOB.quoteSwap, data, TIMEOUT_MS));
    } catch {
      return undefined;
    }
  }

  async prepare(data: PrepareSwapData): Promise<PrepareSwapResult> {
    try {
      return prepareSwapResult.parse(await this.#ask(AGENTS_JOB.prepareSwap, data, PREPARE_TIMEOUT_MS));
    } catch (error) {
      throw new SwapNetworkUnavailableError('the worker did not prepare the swap', { cause: error });
    }
  }

  async holdings(data: ReadHoldingsData): Promise<ReadHoldingsResult> {
    try {
      return readHoldingsResult.parse(await this.#ask(AGENTS_JOB.readHoldings, data, TIMEOUT_MS));
    } catch (error) {
      throw new SwapNetworkUnavailableError('the worker did not read an address', { cause: error });
    }
  }

  async prepareOwn(data: PrepareOwnStepData): Promise<PrepareOwnStepResult> {
    try {
      return prepareOwnStepResult.parse(await this.#ask(AGENTS_JOB.prepareOwnStep, data, PREPARE_TIMEOUT_MS));
    } catch (error) {
      throw new SwapNetworkUnavailableError('the worker did not prepare the step', { cause: error });
    }
  }

  async broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined> {
    try {
      return broadcastTransferResult.parse(await this.#ask(AGENTS_JOB.broadcastTransfer, data, TIMEOUT_MS));
    } catch {
      return undefined;
    }
  }

  async status(data: ChainTransactionStatusData): Promise<ChainTransactionStatusResult | undefined> {
    try {
      return chainTransactionStatusResult.parse(await this.#ask(AGENTS_JOB.chainTransactionStatus, data, TIMEOUT_MS));
    } catch {
      return undefined;
    }
  }

  async balancesChanged(data: BalancesChangedData): Promise<void> {
    await this.#queue.add(AGENTS_JOB.balancesChanged, data, {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
  }
}
