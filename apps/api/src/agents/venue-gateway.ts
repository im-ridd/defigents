import {
  AGENTS_JOB,
  readVenueAccountResult,
  readVenueCandlesResult,
  readVenueMarketsResult,
  submitVenueActionResult,
  type ReadVenueAccountData,
  type ReadVenueAccountResult,
  type ReadVenueCandlesData,
  type ReadVenueCandlesResult,
  type ReadVenueMarketsData,
  type ReadVenueMarketsResult,
  type SubmitVenueActionData,
  type SubmitVenueActionResult,
} from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { VenueUnavailableError } from '../errors.ts';
import { askWorker } from './transfer-network.ts';

/**
 * Venues as the API reaches them for managed wallets (Agents 3-5): through the worker, like the
 * chains. It reads the account and posts what the signer signed; it never signs.
 */
export interface VenueGateway {
  /** Throws `VenueUnavailableError` when the worker or the venue does not answer. */
  account(data: ReadVenueAccountData): Promise<ReadVenueAccountResult>;
  /** `undefined` when the outcome is unknown (no answer in time): the action may have arrived. */
  submit(data: SubmitVenueActionData): Promise<SubmitVenueActionResult | undefined>;
  /** The venue's markets and their marks (Agents 3-6b); throws `VenueUnavailableError` like `account`. */
  markets(data: ReadVenueMarketsData): Promise<ReadVenueMarketsResult>;
  /** A market's candles (Agents 3-10c); throws `VenueUnavailableError` like `account`. */
  candles(data: ReadVenueCandlesData): Promise<ReadVenueCandlesResult>;
}

export class QueueVenueGateway implements VenueGateway {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async account(data: ReadVenueAccountData): Promise<ReadVenueAccountResult> {
    try {
      return readVenueAccountResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.readVenueAccount, data),
      );
    } catch (error) {
      throw new VenueUnavailableError(undefined, { cause: error });
    }
  }

  async markets(data: ReadVenueMarketsData): Promise<ReadVenueMarketsResult> {
    try {
      return readVenueMarketsResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.readVenueMarkets, data),
      );
    } catch (error) {
      throw new VenueUnavailableError(undefined, { cause: error });
    }
  }

  async candles(data: ReadVenueCandlesData): Promise<ReadVenueCandlesResult> {
    try {
      return readVenueCandlesResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.readVenueCandles, data),
      );
    } catch (error) {
      throw new VenueUnavailableError(undefined, { cause: error });
    }
  }

  async submit(data: SubmitVenueActionData): Promise<SubmitVenueActionResult | undefined> {
    try {
      return submitVenueActionResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.submitVenueAction, data),
      );
    } catch {
      return undefined;
    }
  }
}

/** Without Valkey (tests, quick local runs) no venue can be reached. */
export const noVenueGateway: VenueGateway = {
  account: () => Promise.reject(new VenueUnavailableError()),
  submit: () => Promise.resolve(undefined),
  markets: () => Promise.reject(new VenueUnavailableError()),
  candles: () => Promise.reject(new VenueUnavailableError()),
};
