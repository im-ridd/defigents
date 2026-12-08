import type { PoolLinkProvider } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/** One pool of DefiLlama Yields with its details, among them the protocol page to deposit in it. */
export const DEFILLAMA_POOL_DETAILS_URL = 'https://yields.llama.fi/poolsEnriched';

/** Longest link kept: the protocols' deposit pages are well under it. */
const MAX_URL_LENGTH = 2048;

const ResponseSchema = z.object({
  data: z.array(z.object({ pool: z.string(), url: z.string().nullish() })),
});

/** The link as an absolute https URL, normalized (Uniswap's links carry raw JSON); null otherwise. */
function httpsUrl(raw: string | null | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === 'https:' && url.href.length <= MAX_URL_LENGTH ? url.href : null;
}

/**
 * Deposit pages of DefiLlama's yield pools (free, no key, ADR 0036): the pool list has only
 * DefiLlama's own page, so each pool is asked on its own; an unknown pool answers an empty list.
 */
export class DefiLlamaPoolLinks implements PoolLinkProvider {
  readonly id = 'defillama-pool-links';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async getDepositUrl(poolId: string): Promise<string | null> {
    const url = `${DEFILLAMA_POOL_DETAILS_URL}?pool=${encodeURIComponent(poolId)}`;
    const parsed = ResponseSchema.safeParse(await this.#http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'pool details');
    return httpsUrl(parsed.data.data.find((pool) => pool.pool === poolId)?.url);
  }
}
