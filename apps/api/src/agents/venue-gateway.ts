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
import { venueName } from './trading-venues.ts';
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

function unreachable(venue: string, cause?: unknown): VenueUnavailableError {
  return new VenueUnavailableError(`${venueName(venue)} cannot be reached right now: try again later`, { cause });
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
      throw unreachable(data.venue, error);
    }
  }

  async markets(data: ReadVenueMarketsData): Promise<ReadVenueMarketsResult> {
    try {
      return readVenueMarketsResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.readVenueMarkets, data),
      );
    } catch (error) {
      throw unreachable(data.venue, error);
    }
  }

  async candles(data: ReadVenueCandlesData): Promise<ReadVenueCandlesResult> {
    try {
      return readVenueCandlesResult.parse(
        await askWorker(this.#queue, this.#events, AGENTS_JOB.readVenueCandles, data),
      );
    } catch (error) {
      throw unreachable(data.venue, error);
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
  account: ({ venue }) => Promise.reject(unreachable(venue)),
  submit: () => Promise.resolve(undefined),
  markets: ({ venue }) => Promise.reject(unreachable(venue)),
  candles: ({ venue }) => Promise.reject(unreachable(venue)),
};
