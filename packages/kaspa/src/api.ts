import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { apiAddress } from './address.ts';

/** Sompi arrive as JSON numbers beyond 2^53: the HttpClient must use `preciseIntegers` (ADR 0009). */
export const Sompi = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const BalanceSchema = z.object({ balance: Sompi });
const BalancesSchema = z.array(z.object({ address: z.string(), balance: Sompi }));
const ActiveSchema = z.array(
  z.object({ address: z.string(), active: z.boolean(), lastTxBlockTime: z.number().int().nullish() }),
);
const CountSchema = z.object({ total: z.number().int().nonnegative() });
const TxSchema = z.object({
  transaction_id: z.string().regex(/^[0-9a-f]{64}$/),
  block_time: z.number().int().nonnegative(),
  is_accepted: z.boolean().nullish(),
  accepting_block_blue_score: z.number().int().nullish(),
  inputs: z
    .array(z.object({ previous_outpoint_address: z.string().nullish(), previous_outpoint_amount: Sompi.nullish() }))
    .nullish(),
  outputs: z.array(z.object({ amount: Sompi, script_public_key_address: z.string().nullish() })).nullish(),
});
export type KaspaTx = z.infer<typeof TxSchema>;
const PageSchema = z.array(TxSchema);

/** Only the fields the adapters read: transactions are large (scripts, signatures). */
const TX_FIELDS = 'transaction_id,block_time,is_accepted,accepting_block_blue_score,inputs,outputs';

/** Reads of the Kaspa REST API (api.kaspa.org), each answer checked. Addresses without `kaspa:`. */
export class KaspaApi {
  readonly http: HttpClient;
  readonly #baseUrl: string;

  constructor(http: HttpClient, baseUrl: string) {
    this.http = http;
    this.#baseUrl = baseUrl;
  }

  async #get<T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> {
    const raw = await this.http.json({ url: `${this.#baseUrl}${path}` });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.http.service, 'invalid-response', what);
    return parsed.data;
  }

  async #post<T>(path: string, body: unknown, schema: z.ZodType<T>, what: string): Promise<T> {
    const raw = await this.http.json({ url: `${this.#baseUrl}${path}`, method: 'POST', body });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.http.service, 'invalid-response', what);
    return parsed.data;
  }

  /** Balances of several addresses in one call (payloads without `kaspa:`). */
  async balances(payloads: readonly string[]): Promise<Map<string, bigint>> {
    const data = await this.#post(
      '/addresses/balances',
      { addresses: payloads.map(apiAddress) },
      BalancesSchema,
      'balances',
    );
    return new Map(data.map((b) => [b.address.replace(/^kaspa:/, ''), BigInt(b.balance)]));
  }

  /** Which of several addresses ever had a transaction, and the time of the last one (ms). */
  async active(payloads: readonly string[]): Promise<Map<string, number | null>> {
    const data = await this.#post('/addresses/active', { addresses: payloads.map(apiAddress) }, ActiveSchema, 'active');
    return new Map(
      data.filter((a) => a.active).map((a) => [a.address.replace(/^kaspa:/, ''), a.lastTxBlockTime ?? null]),
    );
  }

  async balance(payload: string): Promise<bigint> {
    const data = await this.#get(`/addresses/${apiAddress(payload)}/balance`, BalanceSchema, 'balance');
    return BigInt(data.balance);
  }

  async transactionCount(payload: string): Promise<number> {
    return (await this.#get(`/addresses/${apiAddress(payload)}/transactions-count`, CountSchema, 'count')).total;
  }

  /**
   * A page of the address's transactions, newest first, with the address and amount of every
   * coin spent. `before` and `after` are block times (ms, exclusive); with `after` the page holds
   * the oldest transactions after it.
   */
  async transactions(
    payload: string,
    range: { limit: number; before?: number | undefined; after?: number | undefined },
  ): Promise<KaspaTx[]> {
    const params = new URLSearchParams({
      limit: String(range.limit),
      resolve_previous_outpoints: 'light',
      fields: TX_FIELDS,
    });
    if (range.before !== undefined) params.set('before', String(range.before));
    if (range.after !== undefined) params.set('after', String(range.after));
    return this.#get(
      `/addresses/${apiAddress(payload)}/full-transactions-page?${params.toString()}`,
      PageSchema,
      'transactions',
    );
  }
}
