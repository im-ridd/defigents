import { decimal, type VenueNetwork } from '@defigents/core';
import { ProviderError, type HttpClient, type WeightBudget } from '@defigents/providers';
import { z } from 'zod';

/** Reading Pacifica's public REST API: no key, every answer checked against its schema. */

export const PACIFICA_API_URLS: Readonly<Record<VenueNetwork, string>> = {
  mainnet: 'https://api.pacifica.fi/api/v1',
  testnet: 'https://test-api.pacifica.fi/api/v1',
};

/** An address with no deposit yet, or an order nobody knows, is a 404 with a body: the HTTP client must hand it over. */
export const PACIFICA_READ_STATUSES = [404] as const;

/**
 * What a reading costs of the credits each address has (about 100 a minute without a key), as
 * measured on 2026-12-25: past orders, trades, funding and candles are ten times a plain reading.
 */
export const PACIFICA_CREDITS = { plain: 1, prices: 2, history: 10, candles: 12 } as const;

export const Decimal = z
  .string()
  .regex(/^-?\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));

const NotFound = z.object({ success: z.literal(false), code: z.literal(404) });

export interface PacificaReaderOptions {
  /** Made with `answeredStatuses: PACIFICA_READ_STATUSES`. */
  readonly http: HttpClient;
  readonly network: VenueNetwork;
  /** Paces the readings by their credits; without it they are not paced. */
  readonly budget?: WeightBudget | undefined;
}

export interface PacificaQuery<T> {
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  /** The whole answer, `success` included. */
  readonly schema: z.ZodType<T>;
  /** What is read, for the error. */
  readonly what: string;
  readonly credits?: number;
}

export class PacificaReader {
  readonly #http: HttpClient;
  readonly #url: string;
  readonly #budget: WeightBudget | undefined;

  constructor(options: PacificaReaderOptions) {
    this.#http = options.http;
    this.#url = PACIFICA_API_URLS[options.network];
    this.#budget = options.budget;
  }

  async read<T>(query: PacificaQuery<T>): Promise<T> {
    return this.#checked(query, await this.#body(query));
  }

  /** Null when the venue does not know what was asked. */
  async find<T>(query: PacificaQuery<T>): Promise<T | null> {
    const body = await this.#body(query);
    return NotFound.safeParse(body).success ? null : this.#checked(query, body);
  }

  async #body(query: PacificaQuery<unknown>): Promise<unknown> {
    await this.#budget?.reserve(query.credits ?? PACIFICA_CREDITS.plain);
    const params = new URLSearchParams(
      Object.entries(query.query ?? {}).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, String(value)] as [string, string]],
      ),
    ).toString();
    const search = params === '' ? '' : `?${params}`;
    return this.#http.json({ url: `${this.#url}${query.path}${search}` });
  }

  #checked<T>({ schema, what }: PacificaQuery<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', `invalid ${what}`);
    return parsed.data;
  }
}
