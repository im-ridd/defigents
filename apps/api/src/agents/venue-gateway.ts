import {
  AGENTS_JOB,
  arrivalJobId,
  readVenueAccountResult,
  readVenueCandlesResult,
  readVenueMarketsResult,
  submitVenueActionResult,
  TRACK_TRANSFER_OPTIONS,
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
  /** Starts looking for a withdrawal in the wallet, until the venue has paid it (ADR 0052). */
  followWithdrawal(tenantId: string, operationId: string): Promise<void>;
}

/** The fastest of 59 withdrawals from Hyperliquid took almost four minutes: no hurry for the first look. */
const FIRST_WITHDRAWAL_LOOK_MS = 20_000;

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

  async followWithdrawal(tenantId: string, operationId: string): Promise<void> {
    await this.#queue.add(
      AGENTS_JOB.trackArrival,
      { tenantId, operationId, round: 0 },
      { ...TRACK_TRANSFER_OPTIONS, jobId: arrivalJobId(operationId, 0), delay: FIRST_WITHDRAWAL_LOOK_MS },
    );
  }
}

/** Without Valkey (tests, quick local runs) no venue can be reached. */
export const noVenueGateway: VenueGateway = {
  account: ({ venue }) => Promise.reject(unreachable(venue)),
  submit: () => Promise.resolve(undefined),
  markets: ({ venue }) => Promise.reject(unreachable(venue)),
  candles: ({ venue }) => Promise.reject(unreachable(venue)),
  followWithdrawal: () => Promise.resolve(),
};
