import { evmChainByEvmId, type EvmChain } from '@defigents/evm';
import {
  MemoryReadingStore,
  ProviderError,
  systemClock,
  type Clock,
  type HttpClient,
  type ReadingStore,
} from '@defigents/providers';
import { z } from 'zod';

export const ZERION_BASE_URL = 'https://api.zerion.io/v1';
/** Each page costs one call of a daily budget (2,000 on the free Developer plan). */
const MAX_PAGES = 5;
/** Zerion adds a network a few times a year: its list is read once a day, for every reader. */
const CHAINS_KEY = 'zerion:chains';
const CHAINS_KEPT_MS = 24 * 3_600_000;

const ChainsSchema = z.array(z.object({ id: z.string(), attributes: z.object({ external_id: z.string().nullish() }) }));
const ChainsAnswerSchema = z.object({ data: ChainsSchema });

export interface ZerionOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
  /** Where readings are kept between one call and the next; in memory when absent (tests, scripts). */
  readonly readings?: ReadingStore | undefined;
}

/** What the readers of balances and of positions share: the key, the networks, a wallet's rows. */
export class ZerionApi {
  readonly #http: HttpClient;
  readonly #authorization: string;
  readonly #readings: ReadingStore;

  constructor(options: ZerionOptions) {
    this.#http = options.http;
    const credentials = Buffer.from(options.apiKey + ':').toString('base64');
    this.#authorization = `Basic ${credentials}`;
    this.#readings = options.readings ?? new MemoryReadingStore(options.clock ?? systemClock);
  }

  /** The networks of the catalogue by Zerion's own name for them, through the EIP-155 id it publishes. */
  async chains(): Promise<ReadonlyMap<string, EvmChain>> {
    const known = new Map<string, EvmChain>();
    for (const { id, attributes } of await this.#chainList()) {
      const chain = evmChainByEvmId(Number.parseInt(attributes.external_id ?? '', 16));
      if (chain) known.set(id, chain);
    }
    return known;
  }

  /** Every row of a wallet that Zerion gives for some filters, page after page. */
  async rows<T>(address: string, filters: Readonly<Record<string, string>>, row: z.ZodType<T>): Promise<T[]> {
    const page = z.object({ data: z.array(row), links: z.object({ next: z.string().nullish() }).nullish() });
    const query = new URLSearchParams({ ...filters, currency: 'usd' });
    let url: string | undefined = `${ZERION_BASE_URL}/wallets/${address}/positions/?${query.toString()}`;
    const pages: T[][] = [];
    while (url !== undefined) {
      if (pages.length >= MAX_PAGES) throw new ProviderError(this.#http.service, 'rejected', 'too many pages');
      const answer: z.infer<typeof page> = await this.#read(url, page, 'positions');
      pages.push(answer.data);
      url = answer.links?.next ?? undefined;
    }
    return pages.flat();
  }

  async #chainList(): Promise<z.infer<typeof ChainsSchema>> {
    const kept = ChainsSchema.safeParse(await this.#readings.get(CHAINS_KEY));
    if (kept.success) return kept.data;
    const { data } = await this.#read(`${ZERION_BASE_URL}/chains/`, ChainsAnswerSchema, 'chain list');
    await this.#readings.keep(CHAINS_KEY, data, CHAINS_KEPT_MS);
    return data;
  }

  async #read<T>(url: string, schema: z.ZodType<T>, what: string): Promise<T> {
    const answer = schema.safeParse(await this.#http.json({ url, headers: { authorization: this.#authorization } }));
    if (!answer.success) throw new ProviderError(this.#http.service, 'invalid-response', what);
    return answer.data;
  }
}
