import { AGENTS_JOB, quoteSwapResult, type QuoteSwapData, type QuoteSwapResult } from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { SwapsUnavailableError } from '../errors.ts';
import { askWorker } from './transfer-network.ts';

/** Quotes of swaps through the worker (Agents 3-8b), which holds the keys of the routes. */
export interface SwapQuoter {
  /** Throws `SwapsUnavailableError` when the worker does not answer. */
  quote(data: QuoteSwapData): Promise<QuoteSwapResult>;
}

export class QueueSwapQuoter implements SwapQuoter {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async quote(data: QuoteSwapData): Promise<QuoteSwapResult> {
    try {
      return quoteSwapResult.parse(await askWorker(this.#queue, this.#events, AGENTS_JOB.quoteSwap, data));
    } catch (error) {
      throw new SwapsUnavailableError(undefined, { cause: error });
    }
  }
}

/** Without Valkey (tests, quick local runs) no route can be asked. */
export const noSwapQuoter: SwapQuoter = {
  quote: () => Promise.reject(new SwapsUnavailableError()),
};
