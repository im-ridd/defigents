import { decimal, type DecimalString, type VenueNetwork } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/**
 * Pacifica's public REST API as Agents reads it (Agents 8-3): an account, its positions and settings,
 * its value over time, the markets and their prices. No key. Each address has 100 credits a minute:
 * a reading costs about one, the value over time more than ten (measured on 2026-12-25).
 */

export const PACIFICA_API_URLS: Readonly<Record<VenueNetwork, string>> = {
  mainnet: 'https://api.pacifica.fi/api/v1',
  testnet: 'https://test-api.pacifica.fi/api/v1',
};

/** An address with no deposit yet is a 404 with a body: the HTTP client must hand it over. */
export const PACIFICA_READ_STATUSES = [404] as const;

const Decimal = z
  .string()
  .regex(/^-?\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));

const Account = z.object({
  account_equity: Decimal,
  available_to_withdraw: Decimal,
  total_margin_used: Decimal,
});
const NoAccount = z.object({ success: z.literal(false), code: z.literal(404) });

const Position = z.object({
  symbol: z.string().min(1),
  side: z.enum(['bid', 'ask']),
  amount: Decimal,
  entry_price: Decimal,
  liquidation_price: Decimal.nullable(),
});
const Settings = z.object({ margin_settings: z.array(z.object({ symbol: z.string(), leverage: z.number().int() })) });
const Market = z.object({ symbol: z.string(), max_leverage: z.number().int() });
const Price = z.object({ symbol: z.string(), mark: Decimal });
const ValuePoint = z.object({ account_equity: Decimal, timestamp: z.number().int().positive() });

const answer = <T extends z.ZodType>(data: T) => z.object({ success: z.literal(true), data });

export type RawAccount = z.infer<typeof Account>;
export type RawPosition = z.infer<typeof Position>;
export type RawValuePoint = z.infer<typeof ValuePoint>;

export interface PacificaApiOptions {
  /** Made with `answeredStatuses: PACIFICA_READ_STATUSES`. */
  readonly http: HttpClient;
  readonly network: VenueNetwork;
}

export class PacificaApi {
  readonly #http: HttpClient;
  readonly #url: string;

  constructor(options: PacificaApiOptions) {
    this.#http = options.http;
    this.#url = PACIFICA_API_URLS[options.network];
  }

  /** Null for an address that never deposited. */
  async account(account: string): Promise<RawAccount | null> {
    const body = await this.#http.json({ url: this.#of('/account', account) });
    if (NoAccount.safeParse(body).success) return null;
    return this.#checked(answer(Account), body, 'account').data;
  }

  async positions(account: string): Promise<RawPosition[]> {
    return (await this.#read(this.#of('/positions', account), answer(z.array(Position)), 'positions')).data;
  }

  /** The leverage of each market the account changed; the others are at the market's highest. */
  async leverages(account: string): Promise<ReadonlyMap<string, number>> {
    const { data } = await this.#read(this.#of('/account/settings', account), answer(Settings), 'settings');
    return new Map(data.margin_settings.map((s) => [s.symbol, s.leverage]));
  }

  async highestLeverages(): Promise<ReadonlyMap<string, number>> {
    const { data } = await this.#read(`${this.#url}/info`, answer(z.array(Market)), 'markets');
    return new Map(data.map((m) => [m.symbol, m.max_leverage]));
  }

  async marks(): Promise<ReadonlyMap<string, DecimalString>> {
    const { data } = await this.#read(`${this.#url}/info/prices`, answer(z.array(Price)), 'prices');
    return new Map(data.map((p) => [p.symbol, p.mark]));
  }

  /** What the account was worth over the last thirty days, a point every few hours. */
  async values(account: string): Promise<RawValuePoint[]> {
    const url = `${this.#of('/portfolio', account)}&time_range=30d`;
    return (await this.#read(url, answer(z.array(ValuePoint)), 'values')).data;
  }

  #of(path: string, account: string): string {
    return `${this.#url}${path}?account=${encodeURIComponent(account)}`;
  }

  async #read<T>(url: string, schema: z.ZodType<T>, what: string): Promise<T> {
    return this.#checked(schema, await this.#http.json({ url }), what);
  }

  #checked<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', `invalid ${what}`);
    return parsed.data;
  }
}
