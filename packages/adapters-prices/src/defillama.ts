import {
  decimalFromNumber,
  parseAssetId,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type DailyPriceRequest,
  type Price,
  type PriceHistoryProvider,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
  type Provenance,
} from '@defigents/core';
import { findEvmChain } from '@defigents/evm';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { COINGECKO_COIN_IDS, NON_EVM_CHAINS, TOKEN_PLATFORMS } from './non-evm.ts';

export const DEFILLAMA_BASE_URL = 'https://coins.llama.fi';
const KEYS_PER_REQUEST = 40;
/** DefiLlama's own confidence in a derived price; below this the next provider is asked. */
const MIN_CONFIDENCE = 0.5;

/** DefiLlama chain slugs and the CoinGecko id it uses for each native coin (verified in the spikes). */
const CHAINS: Readonly<Record<number, { llama: string; native: string }>> = {
  1: { llama: 'ethereum', native: 'ethereum' },
  42161: { llama: 'arbitrum', native: 'ethereum' },
  8453: { llama: 'base', native: 'ethereum' },
  10: { llama: 'optimism', native: 'ethereum' },
  56: { llama: 'bsc', native: 'binancecoin' },
  137: { llama: 'polygon', native: 'polygon-ecosystem-token' },
  43114: { llama: 'avax', native: 'avalanche-2' },
  59144: { llama: 'linea', native: 'ethereum' },
  534352: { llama: 'scroll', native: 'ethereum' },
  324: { llama: 'era', native: 'ethereum' },
  146: { llama: 'sonic', native: 'sonic-3' },
  80094: { llama: 'berachain', native: 'berachain-bera' },
  999: { llama: 'hyperliquid', native: 'hyperliquid' },
  130: { llama: 'unichain', native: 'ethereum' },
  81457: { llama: 'blast', native: 'ethereum' },
  100: { llama: 'xdai', native: 'xdai' },
  25: { llama: 'cronos', native: 'crypto-com-chain' },
};

/** The envelope is checked as a whole, each coin on its own: one bad coin must not hide the others. */
const ResponseSchema = z.object({ coins: z.record(z.string(), z.unknown()) });
const CoinSchema = z.object({
  price: z.number().nonnegative(),
  symbol: z.string().nullish(),
  decimals: z.number().int().min(0).max(255).nullish(),
  confidence: z.number().nullish(),
});

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function chainSpec(chain: ChainId): { llama: string; native: string } | undefined {
  const evm = findEvmChain(chain);
  return evm ? CHAINS[evm.evmId] : undefined;
}

/**
 * DefiLlama key of an asset: `coingecko:<id>` for native coins and assets known by coin id,
 * `<chain>:<contract or mint>` for tokens.
 */
export function llamaKey(asset: AssetId): string | undefined {
  const coin = COINGECKO_COIN_IDS[asset];
  if (coin !== undefined) return `coingecko:${coin}`;
  const parts = parseAssetId(asset);
  const platform = TOKEN_PLATFORMS[parts.chainId];
  if (platform) {
    if (parts.assetNamespace !== platform.namespace) return undefined;
    return `${platform.llama}:${platform.llamaAddress?.(parts.assetReference) ?? parts.assetReference}`;
  }
  const spec = chainSpec(parts.chainId);
  if (!spec) return undefined;
  if (parts.assetNamespace === 'slip44') return `coingecko:${spec.native}`;
  return parts.assetNamespace === 'erc20' ? `${spec.llama}:${parts.assetReference}` : undefined;
}

const TOKEN_ICONS_URL = 'https://token-icons.llamao.fi/icons/tokens';

/**
 * DefiLlama's icon of an EVM token (checked live: 20 of the 21 priced tokens that had no logo had
 * one). A missing icon answers 404 and the interface falls back to the token's initials.
 */
export function llamaTokenIcon(asset: AssetId): string | undefined {
  const parts = parseAssetId(asset);
  const evm = findEvmChain(parts.chainId);
  if (!evm || parts.assetNamespace !== 'erc20') return undefined;
  return `${TOKEN_ICONS_URL}/${String(evm.evmId)}/${parts.assetReference}?h=64&w=64`;
}

export interface DefiLlamaOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/** A coin as DefiLlama Coins describes it now. */
export interface LlamaCoin {
  readonly price: number;
  readonly symbol: string | null;
  readonly decimals: number | null;
}

/**
 * Current coins of DefiLlama Coins (free, no key), `KEYS_PER_REQUEST` keys per request, by key in
 * lower case. Malformed coins (seen live: a negative price) and derived prices DefiLlama is not
 * confident about are left out; a malformed answer throws.
 */
export async function readLlamaCoins(http: HttpClient, keys: readonly string[]): Promise<Map<string, LlamaCoin>> {
  const coins = new Map<string, LlamaCoin>();
  for (const batch of chunk(keys, KEYS_PER_REQUEST)) {
    const raw = await http.json({ url: `${DEFILLAMA_BASE_URL}/prices/current/${batch.join(',')}` });
    const parsed = ResponseSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid prices');
    for (const [key, value] of Object.entries(parsed.data.coins)) {
      const coin = CoinSchema.safeParse(value).data;
      if (coin === undefined || (coin.confidence ?? 1) < MIN_CONFIDENCE) continue;
      coins.set(key.toLowerCase(), { price: coin.price, symbol: coin.symbol ?? null, decimals: coin.decimals ?? null });
    }
  }
  return coins;
}

/** Current USD prices from DefiLlama Coins (free, no key). First choice for prices (ADR 0005). */
export class DefiLlamaPrices implements PriceProvider {
  readonly id = 'defillama';
  readonly #options: DefiLlamaOptions;
  readonly #clock: Clock;

  constructor(options: DefiLlamaOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chainSpec(chain) !== undefined || NON_EVM_CHAINS.has(chain);
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    // Keys travel as built (Solana and Tron addresses are case-sensitive base58) and are matched
    // back case-insensitively (DefiLlama may echo EVM addresses in another case).
    const byKey = new Map<string, AssetId[]>();
    const requested = new Map<string, string>();
    for (const asset of new Set(request.assets)) {
      const key = llamaKey(asset);
      if (key === undefined) continue;
      const lower = key.toLowerCase();
      requested.set(lower, requested.get(lower) ?? key);
      byKey.set(lower, [...(byKey.get(lower) ?? []), asset]);
    }
    const report: { prices: Price[]; assets: AssetInfo[] } = { prices: [], assets: [] };
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const coins = await readLlamaCoins(this.#options.http, [...requested.values()]);
    for (const [key, coin] of coins) {
      const native = key.startsWith('coingecko:');
      for (const asset of byKey.get(key) ?? []) {
        report.prices.push({ assetId: asset, usd: decimalFromNumber(coin.price), provenance });
        // A `coingecko:` coin is the same on every chain: its symbol applies, its decimals do not.
        // Token symbols are left to the balance providers (DefiLlama often sends them lowercase).
        report.assets.push(
          native
            ? { assetId: asset, symbol: coin.symbol ?? undefined, provenance }
            : { assetId: asset, decimals: coin.decimals ?? undefined, logoUrl: llamaTokenIcon(asset), provenance },
        );
      }
    }
    return report;
  }
}

/** DefiLlama's chart answers at most this many points per request (coins × days, read 2026-12-01). */
const MAX_CHART_POINTS = 500;
const DAY_SECONDS = 86_400;
const SLACK_SECONDS = 3600;

const ChartSchema = z.object({ coins: z.record(z.string(), z.unknown()) });
const ChartCoinSchema = z.object({
  confidence: z.number().nullish(),
  prices: z.array(z.object({ timestamp: z.number().int(), price: z.number().nonnegative() })),
});

/**
 * Coins that replaced an older one 1:1, whose chart starts at the swap: before that day the older
 * coin's price stands in. Polygon's native coin is POL since 2023-10-26 (checked live 2026-12-04:
 * DefiLlama's POL chart starts then), MATIC before (fees paid in 2022 had no price).
 */
const PREDECESSORS: Readonly<Record<string, { key: string; until: number }>> = {
  'coingecko:polygon-ecosystem-token': { key: 'coingecko:matic-network', until: Date.UTC(2023, 9, 26) / 1000 },
};

interface ChartSpan {
  readonly key: string;
  readonly start: number;
  readonly days: number;
}

/** The chart requests of a window: the older coin's part before a swap, the coin's own after it. */
function chartSpans(key: string, start: number, days: number): ChartSpan[] {
  const before = PREDECESSORS[key];
  const end = start + days * DAY_SECONDS;
  if (before === undefined || start >= before.until) return [{ key, start, days }];
  if (end <= before.until) return [{ key: before.key, start, days }];
  const split = Math.ceil((before.until - start) / DAY_SECONDS);
  return [
    { key: before.key, start, days: split },
    { key, start: start + split * DAY_SECONDS, days: days - split },
  ];
}

/** Daily past prices from DefiLlama's chart (free, no key), one asset per request. */
export class DefiLlamaPriceHistory implements PriceHistoryProvider {
  readonly id = 'defillama-history';
  readonly maxDays = MAX_CHART_POINTS;
  readonly #options: DefiLlamaOptions;

  constructor(options: DefiLlamaOptions) {
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chainSpec(chain) !== undefined || NON_EVM_CHAINS.has(chain);
  }

  async getDailyPrices(request: DailyPriceRequest): Promise<readonly Price[]> {
    const key = llamaKey(request.asset);
    if (key === undefined || request.days <= 0) return [];
    const days = Math.min(request.days, this.maxDays);
    const start = Math.floor(request.from.getTime() / 1000);
    const prices: Price[] = [];
    for (const span of chartSpans(key, start, days)) prices.push(...(await this.#chart(request.asset, span)));
    return prices;
  }

  async #chart(asset: AssetId, { key, start, days }: ChartSpan): Promise<Price[]> {
    const url = `${DEFILLAMA_BASE_URL}/chart/${key}?start=${String(start)}&span=${String(days)}&period=1d`;
    const parsed = ChartSchema.safeParse(await this.#options.http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'invalid chart');
    const entry = Object.entries(parsed.data.coins).find(([k]) => k.toLowerCase() === key.toLowerCase());
    const coin = ChartCoinSchema.safeParse(entry?.[1]).data;
    if (coin === undefined || (coin.confidence ?? 1) < MIN_CONFIDENCE) return [];
    // Points come a few seconds around each day's start: an hour of slack keeps the first one.
    const end = start + days * DAY_SECONDS;
    return coin.prices
      .filter((p) => p.timestamp >= start - SLACK_SECONDS && p.timestamp < end)
      .map((p) => ({
        assetId: asset,
        usd: decimalFromNumber(p.price),
        // Dated at the start of the day it refers to.
        provenance: {
          source: this.id,
          fetchedAt: new Date(Math.round(p.timestamp / DAY_SECONDS) * DAY_SECONDS * 1000),
        },
      }));
  }
}
