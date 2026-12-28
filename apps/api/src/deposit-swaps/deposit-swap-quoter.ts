import {
  LOOKUP_JOB,
  quoteDepositSwapResult,
  type QuoteDepositSwapData,
  type QuoteDepositSwapResult,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { askWorker } from '../agents/transfer-network.ts';
import { SwapsUnavailableError } from '../errors.ts';

/** Quotes of the swaps with a deposit address (ADR 0056), through the worker, which holds the services' keys. */
export interface DepositSwapAsker {
  /** Throws `SwapsUnavailableError` when the worker does not answer. */
  quote(data: QuoteDepositSwapData): Promise<QuoteDepositSwapResult>;
}

/** On the queue of the lookups, so that a page left open never slows the orders of Agents down. */
export class QueueDepositSwapAsker implements DepositSwapAsker {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async quote(data: QuoteDepositSwapData): Promise<QuoteDepositSwapResult> {
    try {
      return quoteDepositSwapResult.parse(
        await askWorker(this.#queue, this.#events, LOOKUP_JOB.quoteDepositSwap, data),
      );
    } catch (error) {
      throw new SwapsUnavailableError(undefined, { cause: error });
    }
  }
}

/** Without Valkey (tests, quick local runs) no service can be asked. */
export const noDepositSwapAsker: DepositSwapAsker = {
  quote: () => Promise.reject(new SwapsUnavailableError()),
};
