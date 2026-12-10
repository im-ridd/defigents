import {
  decimal,
  decimalFromNumber,
  multiplyDecimals,
  PROVIDER_ID,
  type DecimalString,
  type ProjectFacts,
  type ProjectFactsProvider,
  type ProjectHack,
  type ProjectRaise,
  type TokenQuote,
  type TokenQuoteProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const DEFILLAMA_PROTOCOL_URL = 'https://api.llama.fi/protocol';
export const DEFILLAMA_PROTOCOL_PAGE = 'https://defillama.com/protocol';
export const DEFILLAMA_COINS_URL = 'https://coins.llama.fi/prices/current';

const DAY_MS = 86_400_000;
const CHANGE_DAYS = 30;
const MILLION = decimal('1000000');
/** Ids per price request: the URL stays short. */
const QUOTES_PER_REQUEST = 50;

const money = z.number().nonnegative().nullish().catch(null);
const names = z.array(z.string()).nullish().catch(null);

const RaiseSchema = z.object({
  date: z.number().int().positive(),
  round: z.string().nullish().catch(null),
  /** Millions of dollars. */
  amount: money,
  /** Millions of dollars, a number or a string. */
  valuation: z.union([z.number(), z.string()]).nullish().catch(null),
  leadInvestors: names,
  otherInvestors: names,
});

const HackSchema = z.object({
  date: z.number().int().positive(),
  amount: money,
  returnedFunds: money,
  classification: z.string().nullish().catch(null),
});

const TvlPointSchema = z.object({ date: z.number().int().positive(), totalLiquidityUSD: z.number() });

const ProtocolSchema = z.object({
  name: z.string().min(1),
  gecko_id: z.string().nullish(),
  mcap: z.number().nullish(),
  raises: z.array(z.unknown()).nullish(),
  hacks: z.array(z.unknown()).nullish(),
  tvl: z.array(z.unknown()).nullish(),
});

const QuotesSchema = z.object({
  coins: z.record(z.string(), z.object({ price: z.number(), symbol: z.string().nullish() }).nullable().catch(null)),
});

const finite = (value: number | null | undefined): DecimalString | null =>
  value === null || value === undefined || !Number.isFinite(value) || value < 0 ? null : decimalFromNumber(value);

function millions(value: number | string | null | undefined): DecimalString | null {
  const amount = finite(typeof value === 'string' ? Number(value) : value);
  return amount === null ? null : multiplyDecimals(amount, MILLION);
}

const atOf = (seconds: number): Date => new Date(seconds * 1000);
const items = <T>(list: readonly unknown[] | null | undefined, schema: z.ZodType<T>): T[] =>
  (list ?? []).flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });

function raisesOf(list: readonly unknown[] | null | undefined): ProjectRaise[] {
  return items(list, RaiseSchema)
    .map((r) => ({
      at: atOf(r.date),
      round: r.round?.trim() ?? null,
      amountUsd: millions(r.amount),
      valuationUsd: millions(r.valuation),
      leadInvestors: r.leadInvestors ?? [],
      otherInvestors: r.otherInvestors ?? [],
    }))
    .toSorted((a, b) => a.at.getTime() - b.at.getTime());
}

function hacksOf(list: readonly unknown[] | null | undefined): ProjectHack[] {
  return items(list, HackSchema)
    .map((h) => ({
      at: atOf(h.date),
      lostUsd: finite(h.amount),
      returnedUsd: finite(h.returnedFunds),
      classification: h.classification?.trim() ?? null,
    }))
    .toSorted((a, b) => a.at.getTime() - b.at.getTime());
}

/** Current TVL, its change over 30 days and the first day with deposits, from the daily series. */
function tvlOf(
  list: readonly unknown[] | null | undefined,
): Pick<ProjectFacts, 'tvlUsd' | 'tvlChange30d' | 'firstTvlAt'> {
  const points = items(list, TvlPointSchema)
    .filter((p) => Number.isFinite(p.totalLiquidityUSD) && p.totalLiquidityUSD >= 0)
    .toSorted((a, b) => a.date - b.date);
  const last = points.at(-1);
  if (last === undefined) return { tvlUsd: null, tvlChange30d: null, firstTvlAt: null };
  const first = points.find((p) => p.totalLiquidityUSD > 0);
  const cutoff = last.date - (CHANGE_DAYS * DAY_MS) / 1000;
  const before = points.findLast((p) => p.date <= cutoff);
  const change =
    before !== undefined && before.totalLiquidityUSD > 0
      ? Math.round((last.totalLiquidityUSD / before.totalLiquidityUSD - 1) * 10_000) / 100
      : null;
  return {
    tvlUsd: finite(last.totalLiquidityUSD),
    tvlChange30d: change === null || !Number.isFinite(change) ? null : decimalFromNumber(change),
    firstTvlAt: first === undefined ? null : atOf(first.date),
  };
}

/**
 * Facts about a project from DefiLlama's protocol page data (free, no key): TVL history, funding
 * rounds with investors, hacks and the token. A parent id (`pacifica`) sums its products. An id
 * DefiLlama does not know answers HTTP 400.
 */
export class DefiLlamaProjectFacts implements ProjectFactsProvider {
  readonly id = 'defillama-project-facts';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async getFacts(slug: string): Promise<ProjectFacts | null> {
    if (!PROVIDER_ID.test(slug)) return null;
    let body: unknown;
    try {
      body = await this.#http.json({ url: `${DEFILLAMA_PROTOCOL_URL}/${slug}` });
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'rejected') return null;
      throw error;
    }
    const parsed = ProtocolSchema.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'protocol');
    const raw = parsed.data;
    const geckoId = raw.gecko_id?.trim() ?? '';
    return {
      slug,
      name: raw.name,
      page: `${DEFILLAMA_PROTOCOL_PAGE}/${slug}`,
      ...tvlOf(raw.tvl),
      raises: raisesOf(raw.raises),
      hacks: hacksOf(raw.hacks),
      token: PROVIDER_ID.test(geckoId) ? { coingeckoId: geckoId, marketCapUsd: finite(raw.mcap) } : null,
    };
  }
}

/** Token prices by CoinGecko id from DefiLlama's coins API (free, no key), 50 ids per request. */
export class DefiLlamaTokenQuotes implements TokenQuoteProvider {
  readonly id = 'defillama-token-quotes';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async getQuotes(coingeckoIds: readonly string[]): Promise<readonly TokenQuote[]> {
    const ids = [...new Set(coingeckoIds)].filter((id) => PROVIDER_ID.test(id));
    const quotes: TokenQuote[] = [];
    for (let start = 0; start < ids.length; start += QUOTES_PER_REQUEST) {
      quotes.push(...(await this.#chunk(ids.slice(start, start + QUOTES_PER_REQUEST))));
    }
    return quotes;
  }

  async #chunk(ids: readonly string[]): Promise<TokenQuote[]> {
    const keys = ids.map((id) => `coingecko:${id}`).join(',');
    const parsed = QuotesSchema.safeParse(await this.#http.json({ url: `${DEFILLAMA_COINS_URL}/${keys}` }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'coins');
    return ids.flatMap((id) => {
      const coin = parsed.data.coins[`coingecko:${id}`];
      const price = coin === undefined || coin === null || coin.price <= 0 ? null : finite(coin.price);
      const symbol = coin?.symbol?.trim() ?? '';
      return price === null ? [] : [{ coingeckoId: id, symbol: symbol === '' ? null : symbol, priceUsd: price }];
    });
  }
}
