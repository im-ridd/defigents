import {
  decimalFromNumber,
  parseAssetId,
  sameCoinPrice,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type CoinDescriber,
  type DecimalString,
  type TickerCoin,
  type TickerCoinInfo,
  type Price,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
  type Provenance,
} from '@defigents/core';
import { findEvmChain } from '@defigents/evm';
import {
  MemoryRecallStore,
  ProviderError,
  systemClock,
  type Clock,
  type HttpClient,
  type RecallStore,
} from '@defigents/providers';
import { z } from 'zod';
import { COINGECKO_COIN_IDS, NON_EVM_CHAINS, TOKEN_PLATFORMS } from './non-evm.ts';

export const COINGECKO_DEMO_BASE_URL = 'https://api.coingecko.com/api/v3';
/** A token CoinGecko does not know (or does not price) is asked again after this long: new listings are rare. */
const UNKNOWN_TOKEN_MS = 7 * 86_400_000;
/**
 * A token CoinGecko priced is asked again after this long. The tokens that reach CoinGecko are the
 * ones DefiLlama does not price: at every round (15 minutes) they took ~950 calls a day, three times
 * the free month (production, 2026-12-05). Meanwhile the app shows their last price.
 */
const PRICED_TOKEN_MS = 6 * 3_600_000;
/** Small budget (30 calls/min, 10k/month on Demo): tokens are asked one by one, so cap a run. */
const MAX_TOKENS_PER_RUN = 25;
const MAX_IDS_PER_REQUEST = 100;

const PlatformsSchema = z.array(
  z.object({ id: z.string(), chain_identifier: z.number().nullish(), native_coin_id: z.string().nullish() }),
);

const MarketsSchema = z.array(z.unknown());
const MarketSchema = z.object({
  id: z.string(),
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  image: z.string().nullish(),
  current_price: z.number().nonnegative().nullish(),
});

const ContractSchema = z.object({
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  image: z.object({ large: z.string().nullish(), small: z.string().nullish() }).nullish(),
  detail_platforms: z.record(z.string(), z.object({ decimal_place: z.number().nullish() }).nullish()).nullish(),
  market_data: z.object({ current_price: z.object({ usd: z.number().nonnegative().nullish() }).nullish() }).nullish(),
});

interface Platform {
  id: string;
  nativeCoinId: string | undefined;
}

type Target = { kind: 'coin'; id: string } | { kind: 'token'; platform: string; address: string };

/** How CoinGecko knows an asset: by coin id (natives, Steem/Hive) or by platform and contract. */
function classify(asset: AssetId, platforms: ReadonlyMap<number, Platform>): Target | undefined {
  const coin = COINGECKO_COIN_IDS[asset];
  if (coin !== undefined) return { kind: 'coin', id: coin };
  const parts = parseAssetId(asset);
  const nonEvm = TOKEN_PLATFORMS[parts.chainId];
  if (nonEvm) {
    return parts.assetNamespace === nonEvm.namespace
      ? {
          kind: 'token',
          platform: nonEvm.coingecko,
          address: nonEvm.coingeckoAddress?.(parts.assetReference) ?? parts.assetReference,
        }
      : undefined;
  }
  const evm = findEvmChain(parts.chainId);
  const platform = evm ? platforms.get(evm.evmId) : undefined;
  if (!platform) return undefined;
  if (parts.assetNamespace === 'slip44' && platform.nativeCoinId) return { kind: 'coin', id: platform.nativeCoinId };
  return parts.assetNamespace === 'erc20'
    ? { kind: 'token', platform: platform.id, address: parts.assetReference }
    : undefined;
}

export interface CoinGeckoOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
  /** Tokens not to ask again yet; on Valkey in the worker, so restarts do not ask them again. */
  readonly recall?: RecallStore | undefined;
}

interface TokenTarget {
  readonly asset: AssetId;
  readonly platform: string;
  readonly address: string;
}

/**
 * CoinGecko Demo: backup for prices and source of descriptive metadata (names, logos), ADR 0005.
 * Platforms are mapped through their EIP-155 id (`/asset_platforms`, cached per process).
 */
export class CoinGeckoPrices implements PriceProvider {
  readonly id = 'coingecko';
  readonly #options: CoinGeckoOptions;
  readonly #clock: Clock;
  readonly #recall: RecallStore;
  #platforms: Promise<Map<number, Platform>> | undefined;

  constructor(options: CoinGeckoOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    this.#recall = options.recall ?? new MemoryRecallStore(this.#clock);
  }

  supportsChain(chain: ChainId): boolean {
    return findEvmChain(chain) !== undefined || NON_EVM_CHAINS.has(chain);
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const platforms = await this.#platformMap();
    const report: { prices: Price[]; assets: AssetInfo[] } = { prices: [], assets: [] };
    const natives = new Map<string, AssetId[]>();
    const tokens: TokenTarget[] = [];
    for (const asset of new Set(request.assets)) {
      const target = classify(asset, platforms);
      if (target?.kind === 'coin') natives.set(target.id, [...(natives.get(target.id) ?? []), asset]);
      if (target?.kind === 'token') tokens.push({ asset, platform: target.platform, address: target.address });
    }
    await this.#readNatives(natives, report);
    const held = await this.#recall.held(tokens.map(recallKey));
    const asked = tokens.filter((t) => !held.has(recallKey(t)));
    await this.#readTokens(asked.slice(0, MAX_TOKENS_PER_RUN), report);
    return report;
  }

  #headers(): Record<string, string> {
    return { 'x-cg-demo-api-key': this.#options.apiKey };
  }

  #provenance(): Provenance {
    return { source: this.id, fetchedAt: new Date(this.#clock.now()) };
  }

  #invalid(what: string): ProviderError {
    return new ProviderError(this.#options.http.service, 'invalid-response', `invalid ${what}`);
  }

  #platformMap(): Promise<Map<number, Platform>> {
    this.#platforms ??= this.#loadPlatforms().catch((error: unknown) => {
      this.#platforms = undefined;
      throw error;
    });
    return this.#platforms;
  }

  async #loadPlatforms(): Promise<Map<number, Platform>> {
    const raw = await this.#options.http.json({
      url: `${COINGECKO_DEMO_BASE_URL}/asset_platforms`,
      headers: this.#headers(),
    });
    const parsed = PlatformsSchema.safeParse(raw);
    if (!parsed.success) throw this.#invalid('platform list');
    const map = new Map<number, Platform>();
    for (const p of parsed.data) {
      if (typeof p.chain_identifier === 'number') {
        map.set(p.chain_identifier, { id: p.id, nativeCoinId: p.native_coin_id ?? undefined });
      }
    }
    return map;
  }

  /** Native coins in batches through `/coins/markets` (price, name and logo in one call). */
  async #readNatives(natives: Map<string, AssetId[]>, report: { prices: Price[]; assets: AssetInfo[] }): Promise<void> {
    const ids = [...natives.keys()];
    for (let i = 0; i < ids.length; i += MAX_IDS_PER_REQUEST) {
      const query = new URLSearchParams({ vs_currency: 'usd', ids: ids.slice(i, i + MAX_IDS_PER_REQUEST).join(',') });
      const raw = await this.#options.http.json({
        url: `${COINGECKO_DEMO_BASE_URL}/coins/markets?${query.toString()}`,
        headers: this.#headers(),
      });
      const parsed = MarketsSchema.safeParse(raw);
      if (!parsed.success) throw this.#invalid('market data');
      const provenance = this.#provenance();
      // Each coin on its own: a malformed one is skipped, the others are kept.
      const coins = parsed.data.flatMap((item) => MarketSchema.safeParse(item).data ?? []);
      for (const coin of coins) {
        for (const asset of natives.get(coin.id) ?? []) {
          if (coin.current_price !== null && coin.current_price !== undefined) {
            report.prices.push({ assetId: asset, usd: decimalFromNumber(coin.current_price), provenance });
          }
          report.assets.push({
            assetId: asset,
            symbol: coin.symbol?.toUpperCase(),
            name: coin.name ?? undefined,
            logoUrl: coin.image ?? undefined,
            provenance,
          });
        }
      }
    }
  }

  /**
   * Tokens one by one (`/coins/{platform}/contract/{address}`). A token CoinGecko does not know (404)
   * is skipped; any other failure stops the run and keeps what was already read.
   */
  async #readTokens(tokens: readonly TokenTarget[], report: { prices: Price[]; assets: AssetInfo[] }): Promise<void> {
    const query = 'localization=false&tickers=false&community_data=false&developer_data=false&sparkline=false';
    for (const token of tokens) {
      let raw: unknown;
      try {
        raw = await this.#options.http.json({
          url: `${COINGECKO_DEMO_BASE_URL}/coins/${token.platform}/contract/${token.address}?${query}`,
          headers: this.#headers(),
        });
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'rejected') {
          await this.#recall.hold(recallKey(token), this.#clock.now() + UNKNOWN_TOKEN_MS);
          continue;
        }
        if (report.prices.length === 0 && report.assets.length === 0) throw error;
        return;
      }
      const priced = this.#addToken(token, raw, report);
      await this.#recall.hold(recallKey(token), this.#clock.now() + (priced ? PRICED_TOKEN_MS : UNKNOWN_TOKEN_MS));
    }
  }

  /** Adds what CoinGecko said about a token; returns whether it gave a price. */
  #addToken(token: TokenTarget, raw: unknown, report: { prices: Price[]; assets: AssetInfo[] }): boolean {
    const parsed = ContractSchema.safeParse(raw);
    // A malformed token answer only loses that token.
    if (!parsed.success) return false;
    const coin = parsed.data;
    const provenance = this.#provenance();
    const usd = coin.market_data?.current_price?.usd;
    const priced = usd !== null && usd !== undefined;
    if (priced) report.prices.push({ assetId: token.asset, usd: decimalFromNumber(usd), provenance });
    report.assets.push({
      assetId: token.asset,
      decimals: coin.detail_platforms?.[token.platform]?.decimal_place ?? undefined,
      symbol: coin.symbol?.toUpperCase(),
      name: coin.name ?? undefined,
      logoUrl: coin.image?.large ?? coin.image?.small ?? undefined,
      provenance,
    });
    return priced;
  }
}

function recallKey(token: TokenTarget): string {
  return `coingecko:${token.platform}/${token.address}`;
}

/** Tickers per `/coins/markets` request: CoinGecko accepts a long list of symbols. */
const MAX_SYMBOLS_PER_REQUEST = 50;

/**
 * Names and logos of coins held on an exchange (Fase 8a), from CoinGecko's `/coins/markets` by
 * symbol (`include_tokens=top`: the largest coin of each ticker). A coin is taken only when its
 * price is within 5% of the exchange's, so a ticker shared by two coins never gets the wrong logo.
 * Tickers it could not match are not asked again in this process.
 */
export class CoinGeckoTickers implements CoinDescriber {
  readonly id = 'coingecko-tickers';
  readonly #options: CoinGeckoOptions;
  readonly #unknown = new Set<string>();

  constructor(options: CoinGeckoOptions) {
    this.#options = options;
  }

  async describe(coins: readonly TickerCoin[]): Promise<TickerCoinInfo[]> {
    const wanted = new Map(coins.filter((c) => !this.#unknown.has(c.symbol)).map((c) => [c.symbol.toLowerCase(), c]));
    const out: TickerCoinInfo[] = [];
    const symbols = [...wanted.keys()];
    for (let i = 0; i < symbols.length; i += MAX_SYMBOLS_PER_REQUEST) {
      const batch = symbols.slice(i, i + MAX_SYMBOLS_PER_REQUEST);
      const query = new URLSearchParams({ vs_currency: 'usd', symbols: batch.join(','), include_tokens: 'top' });
      const raw = await this.#options.http.json({
        url: `${COINGECKO_DEMO_BASE_URL}/coins/markets?${query.toString()}`,
        headers: { 'x-cg-demo-api-key': this.#options.apiKey },
      });
      const parsed = MarketsSchema.safeParse(raw);
      if (!parsed.success)
        throw new ProviderError(this.#options.http.service, 'invalid-response', 'invalid market data');
      const found = parsed.data.flatMap((item) => MarketSchema.safeParse(item).data ?? []);
      for (const symbol of batch) {
        const coin = wanted.get(symbol);
        const match = found.find((m) => m.symbol?.toLowerCase() === symbol && samePrice(m.current_price, coin?.usd));
        if (coin && match?.name) out.push({ symbol: coin.symbol, name: match.name, logoUrl: match.image ?? undefined });
        else if (coin) this.#unknown.add(coin.symbol);
      }
    }
    return out;
  }
}

function samePrice(price: number | null | undefined, reference: DecimalString | undefined): boolean {
  return (
    price !== null &&
    price !== undefined &&
    reference !== undefined &&
    sameCoinPrice(decimalFromNumber(price), reference)
  );
}
