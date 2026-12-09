import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/** Tronscan's API: needs a free key (without one it suspends the client after 3 calls a second). */
export const TRONSCAN_API = 'https://apilist.tronscanapi.com/api';
/** Rows per page: Tronscan's maximum. */
export const TRONSCAN_PAGE_SIZE = 50;

const RowSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  timestamp: z.number().int().nonnegative(),
});
const PageSchema = z.object({ data: z.array(RowSchema) });

/** One internal call that touched the address: the transaction holding it and its time (ms). */
export type InternalCall = z.infer<typeof RowSchema>;

/**
 * Which part of the list, newest first. Both bounds are inclusive; `offset` skips rows within them
 * (calls of one transaction share its time).
 */
export interface InternalCallQuery {
  readonly from?: number | undefined;
  readonly until?: number | undefined;
  readonly offset: number;
}

/**
 * Transactions signed by others that moved TRX to or from an address through a contract (payouts
 * of games and dividends): TronGrid's lists leave them out, an indexer has them.
 */
export interface TronInternalIndex {
  page(address: string, query: InternalCallQuery): Promise<{ calls: InternalCall[]; last: boolean }>;
}

export interface TronscanOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
}

/** The internal calls of an address from Tronscan (checked 2026-12-09). */
export class TronscanInternalCalls implements TronInternalIndex {
  readonly #options: TronscanOptions;

  constructor(options: TronscanOptions) {
    this.#options = options;
  }

  async page(address: string, query: InternalCallQuery): Promise<{ calls: InternalCall[]; last: boolean }> {
    const params = new URLSearchParams({
      address,
      start: String(query.offset),
      limit: String(TRONSCAN_PAGE_SIZE),
    });
    if (query.from !== undefined) params.set('start_timestamp', String(query.from));
    if (query.until !== undefined) params.set('end_timestamp', String(query.until));
    const raw = await this.#options.http.json({
      url: `${TRONSCAN_API}/internal-transaction?${params.toString()}`,
      headers: { 'TRON-PRO-API-KEY': this.#options.apiKey },
    });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'internal transactions');
    }
    const calls = parsed.data.data;
    return { calls, last: calls.length < TRONSCAN_PAGE_SIZE };
  }
}
