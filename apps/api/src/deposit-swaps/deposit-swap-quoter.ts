import {
  agreeOwnSwapResult,
  findSwapTokensResult,
  keepSwapTokenResult,
  LOOKUP_JOB,
  openDepositSwapResult,
  quoteDepositSwapResult,
  swapFeesHeldResult,
  type AgreeOwnSwapResult,
  type FindSwapTokensData,
  type FindSwapTokensResult,
  type KeepSwapTokenResult,
  type OpenDepositSwapData,
  type OpenDepositSwapResult,
  type QuoteDepositSwapData,
  type QuoteDepositSwapResult,
  type SwapFeesHeldResult,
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
  /** The same for a swap we sign (ADR 0063): its terms now, without an address. */
  agreeOwn(data: OpenDepositSwapData): Promise<AgreeOwnSwapResult>;
  /** Tokens besides the coins of the page; throws like `quote`. */
  findTokens(data: FindSwapTokensData): Promise<FindSwapTokensResult>;
  /** Adds one to the coins of the page, as the service that swaps it describes it. */
  keepToken(asset: string): Promise<KeepSwapTokenResult>;
  /** Our fee that the services hold for `account`; throws like `quote`. */
  feesHeld(account: string): Promise<SwapFeesHeldResult>;
}

const NOT_OPENED = 'The swap could not be opened: nothing was sent, try again in a minute';
const NO_FEES = 'What the services hold cannot be read right now: try again in a minute';
const NO_SEARCH = 'Other tokens cannot be searched right now: try again in a minute';

/** On the queue of the lookups, so that a page left open never slows the orders of Agents down. */
export class QueueDepositSwapAsker implements DepositSwapAsker {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  quote(data: QuoteDepositSwapData): Promise<QuoteDepositSwapResult> {
    return this.#ask(LOOKUP_JOB.quoteDepositSwap, data, (answer) => quoteDepositSwapResult.parse(answer));
  }

  open(data: OpenDepositSwapData): Promise<OpenDepositSwapResult> {
    return this.#ask(LOOKUP_JOB.openDepositSwap, data, (answer) => openDepositSwapResult.parse(answer), NOT_OPENED);
  }

  agreeOwn(data: OpenDepositSwapData): Promise<AgreeOwnSwapResult> {
    return this.#ask(LOOKUP_JOB.agreeOwnSwap, data, (answer) => agreeOwnSwapResult.parse(answer), NOT_OPENED);
  }

  findTokens(data: FindSwapTokensData): Promise<FindSwapTokensResult> {
    return this.#ask(LOOKUP_JOB.findSwapTokens, data, (answer) => findSwapTokensResult.parse(answer), NO_SEARCH);
  }

  keepToken(asset: string): Promise<KeepSwapTokenResult> {
    return this.#ask(LOOKUP_JOB.keepSwapToken, { asset }, (answer) => keepSwapTokenResult.parse(answer), NO_SEARCH);
  }

  feesHeld(account: string): Promise<SwapFeesHeldResult> {
    return this.#ask(LOOKUP_JOB.swapFeesHeld, { account }, (answer) => swapFeesHeldResult.parse(answer), NO_FEES);
  }

  async #ask<T>(job: string, data: object, read: (answer: unknown) => T, failed?: string): Promise<T> {
    try {
      return read(await askWorker(this.#queue, this.#events, job, data));
    } catch (error) {
      throw new SwapsUnavailableError(failed, { cause: error });
    }
  }
}

/** Without Valkey (tests, quick local runs) no service can be asked. */
export const noDepositSwapAsker: DepositSwapAsker = {
  quote: () => Promise.reject(new SwapsUnavailableError()),
  open: () => Promise.reject(new SwapsUnavailableError(NOT_OPENED)),
  agreeOwn: () => Promise.reject(new SwapsUnavailableError(NOT_OPENED)),
  findTokens: () => Promise.reject(new SwapsUnavailableError(NO_SEARCH)),
  keepToken: () => Promise.reject(new SwapsUnavailableError(NO_SEARCH)),
  feesHeld: () => Promise.reject(new SwapsUnavailableError(NO_FEES)),
};
