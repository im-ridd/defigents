import { decimal, decimalFromNumber } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/** Reading Imperial's public API: no key, every answer checked against its schema. */

export const IMPERIAL_API_URL = 'https://api.imperial.trade/api/v1';

/** An order nobody knows is a 404 with a body: the HTTP client must hand it over. */
export const IMPERIAL_READ_STATUSES = [404] as const;

export const Decimal = z
  .string()
  .regex(/^-?\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));
/** The markets come with JSON numbers: read as they are written, never computed with. */
export const NumberDecimal = z.number().transform((value) => decimalFromNumber(value));
/** Whole units, as text: `-39532`. */
export const Units = z.string().regex(/^-?\d+$/);

const NotFound = z.object({ error: z.string().regex(/not found$/u) });

export interface ImperialReaderOptions {
  /** Made with `answeredStatuses: IMPERIAL_READ_STATUSES`. */
  readonly http: HttpClient;
}

export interface ImperialQuery<T> {
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly schema: z.ZodType<T>;
  /** What is read, for the error. */
  readonly what: string;
}

export class ImperialReader {
  readonly #http: HttpClient;

  constructor(options: ImperialReaderOptions) {
    this.#http = options.http;
  }

  async read<T>(query: ImperialQuery<T>): Promise<T> {
    return this.#checked(query, await this.#body(query));
  }

  /** Null when Imperial does not know what was asked. */
  async find<T>(query: ImperialQuery<T>): Promise<T | null> {
    const body = await this.#body(query);
    return NotFound.safeParse(body).success ? null : this.#checked(query, body);
  }

  #body(query: ImperialQuery<unknown>): Promise<unknown> {
    const params = new URLSearchParams(
      Object.entries(query.query ?? {}).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, String(value)] as [string, string]],
      ),
    ).toString();
    const search = params === '' ? '' : `?${params}`;
    return this.#http.json({ url: `${IMPERIAL_API_URL}${query.path}${search}` });
  }

  #checked<T>({ schema, what }: ImperialQuery<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', `invalid ${what}`);
    return parsed.data;
  }
}
