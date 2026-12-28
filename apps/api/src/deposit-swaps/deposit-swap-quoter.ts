import {
  LOOKUP_JOB,
  openDepositSwapResult,
  quoteDepositSwapResult,
  type OpenDepositSwapData,
  type OpenDepositSwapResult,
  type QuoteDepositSwapData,
  type QuoteDepositSwapResult,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { askWorker } from '../agents/transfer-network.ts';
import { SwapsUnavailableError } from '../errors.ts';

/** The swaps with a deposit address (ADR 0056), through the worker, which holds the services' keys. */
export interface DepositSwapAsker {
  /** Throws `SwapsUnavailableError` when the worker does not answer. */
  quote(data: QuoteDepositSwapData): Promise<QuoteDepositSwapResult>;
  /**
   * Makes a deposit address. When this throws an address may exist at the service, but nobody was shown it:
   * nothing can be lost, and asking again makes another.
   */
  open(data: OpenDepositSwapData): Promise<OpenDepositSwapResult>;
}

const NOT_OPENED = 'The swap could not be opened: nothing was sent, try again in a minute';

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

  async open(data: OpenDepositSwapData): Promise<OpenDepositSwapResult> {
    try {
      return openDepositSwapResult.parse(await askWorker(this.#queue, this.#events, LOOKUP_JOB.openDepositSwap, data));
    } catch (error) {
      throw new SwapsUnavailableError(NOT_OPENED, { cause: error });
    }
  }
}

/** Without Valkey (tests, quick local runs) no service can be asked. */
export const noDepositSwapAsker: DepositSwapAsker = {
  quote: () => Promise.reject(new SwapsUnavailableError()),
  open: () => Promise.reject(new SwapsUnavailableError(NOT_OPENED)),
};
