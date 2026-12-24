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
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { COINGECKO_COIN_IDS, NON_EVM_CHAINS, TOKEN_PLATFORMS } from './non-evm.ts';

export const COINGECKO_DEMO_BASE_URL = 'https://api.coingecko.com/api/v3';
/** CoinGecko's networks and the contracts of its coins are read again once a day. */
const DIRECTORY_MS = 86_400_000;
/**
 * Meanwhile a coin's last reading is given again: with a price round every 15 minutes, one in four
 * asks. Demo gives 10k calls a month, and only the coins DefiLlama does not price get here.
 */
const READING_MS = 55 * 60_000;
/** The 100 longest coin ids make a URL CoinGecko takes, 250 of them do not (tried on 2026-12-23). */
const MAX_IDS_PER_REQUEST = 100;

const ListSchema = z.array(z.unknown());
const PlatformSchema = z.object({
  id: z.string(),
  chain_identifier: z.number().nullish(),
  native_coin_id: z.string().nullish(),
});
const ListedCoinSchema = z.object({
  id: z.string(),
  platforms: z.record(z.string(), z.string().nullish()).nullish(),
});
const MarketCoinSchema = z.object({
  id: z.string(),
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  image: z.string().nullish(),
  current_price: z.number().nonnegative().nullish(),
});
type MarketCoin = z.infer<typeof MarketCoinSchema>;

interface CoinGeckoAccess {
  readonly apiKey: string;
  readonly http: HttpClient;
}

/** The items of a list endpoint, each on its own: a malformed one is skipped, the others are kept. */
async function readList<T>(access: CoinGeckoAccess, path: string, schema: z.ZodType<T>, what: string): Promise<T[]> {
  const raw = await access.http.json({
    url: `${COINGECKO_DEMO_BASE_URL}/${path}`,
    headers: { 'x-cg-demo-api-key': access.apiKey },
  });
  const list = ListSchema.safeParse(raw);
  if (!list.success) throw new ProviderError(access.http.service, 'invalid-response', `invalid ${what}`);
  return list.data.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

interface Platform {
  readonly id: string;
  readonly nativeCoinId: string | undefined;
}

/** What CoinGecko covers: its networks by EIP-155 id and its coins by contract (`contractKey`). */
interface Directory {
  readonly platforms: ReadonlyMap<number, Platform>;
  readonly coins: ReadonlyMap<string, string>;
}

/** EVM addresses in lowercase (CoinGecko lists some with a checksum); the others are case-sensitive. */
function contractKey(platform: string, address: string): string {
  return `${platform}/${address.startsWith('0x') ? address.toLowerCase() : address}`;
}

/** CoinGecko's coin for an asset, by id (natives, Steem and Hive) or by a token's contract. */
function coinOf(asset: AssetId, directory: Directory): string | undefined {
  const known = COINGECKO_COIN_IDS[asset];
  if (known !== undefined) return known;
  const { chainId, assetNamespace, assetReference } = parseAssetId(asset);
  const nonEvm = TOKEN_PLATFORMS[chainId];
  if (nonEvm) {
    if (assetNamespace !== nonEvm.namespace) return undefined;
    const address = nonEvm.coingeckoAddress?.(assetReference) ?? assetReference;
    return directory.coins.get(contractKey(nonEvm.coingecko, address));
  }
  const evm = findEvmChain(chainId);
  const platform = evm ? directory.platforms.get(evm.evmId) : undefined;
  if (!platform) return undefined;
  if (assetNamespace === 'slip44') return platform.nativeCoinId;
  return assetNamespace === 'erc20' ? directory.coins.get(contractKey(platform.id, assetReference)) : undefined;
}

/** A coin as last read; without `coin` when CoinGecko left it out of the answer. */
interface Reading {
  readonly at: number;
  readonly coin: MarketCoin | undefined;
}

export interface CoinGeckoOptions extends CoinGeckoAccess {
  readonly clock?: Clock | undefined;
}

/**
 * CoinGecko Demo: backup for prices and source of descriptive metadata (names, logos), ADR 0005.
 * Its month counts calls, not coins: all the coins are read together, and a token is matched to its
 * coin on CoinGecko's own list of contracts, so one that is not listed never costs a call.
 */
export class CoinGeckoPrices implements PriceProvider {
  readonly id = 'coingecko';
  readonly #options: CoinGeckoOptions;
  readonly #clock: Clock;
  readonly #readings = new Map<string, Reading>();
  #directory: { readonly at: number; readonly value: Promise<Directory> } | undefined;

  constructor(options: CoinGeckoOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return findEvmChain(chain) !== undefined || NON_EVM_CHAINS.has(chain);
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const directory = await this.#currentDirectory();
    const assets = new Map<string, AssetId[]>();
    for (const asset of new Set(request.assets)) {
      const coin = coinOf(asset, directory);
      if (coin !== undefined) assets.set(coin, [...(assets.get(coin) ?? []), asset]);
    }
    await this.#refresh([...assets.keys()]);
    return this.#report(assets);
  }

  #currentDirectory(): Promise<Directory> {
    const now = this.#clock.now();
    if (this.#directory === undefined || now - this.#directory.at >= DIRECTORY_MS) {
      const value = this.#loadDirectory().catch((error: unknown) => {
        this.#directory = undefined;
        throw error;
      });
      this.#directory = { at: now, value };
    }
    return this.#directory.value;
  }

  async #loadDirectory(): Promise<Directory> {
    const platforms = new Map<number, Platform>();
    for (const p of await readList(this.#options, 'asset_platforms', PlatformSchema, 'platform list')) {
      if (typeof p.chain_identifier !== 'number') continue;
      platforms.set(p.chain_identifier, { id: p.id, nativeCoinId: p.native_coin_id ?? undefined });
    }
    const coins = new Map<string, string>();
    for (const coin of await readList(
      this.#options,
      'coins/list?include_platform=true',
      ListedCoinSchema,
      'coin list',
    )) {
      for (const [platform, address] of Object.entries(coin.platforms ?? {})) {
        if (address) coins.set(contractKey(platform, address), coin.id);
      }
    }
    // Kept for a day: an answer nothing was understood of must not leave every token without a price.
    if (platforms.size === 0 || coins.size === 0) {
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'empty coin directory');
    }
    return { platforms, coins };
  }

  /** Reads all the coins again as soon as one is due, so that they fall due together the next time. */
  async #refresh(ids: readonly string[]): Promise<void> {
    const now = this.#clock.now();
    const fresh = (id: string): boolean => {
      const reading = this.#readings.get(id);
      return reading !== undefined && now - reading.at < READING_MS;
    };
    if (ids.every(fresh)) return;
    for (let i = 0; i < ids.length; i += MAX_IDS_PER_REQUEST) {
      const batch = ids.slice(i, i + MAX_IDS_PER_REQUEST);
      const query = new URLSearchParams({ vs_currency: 'usd', ids: batch.join(',') });
      const path = `coins/markets?${query.toString()}`;
      const coins = await readList(this.#options, path, MarketCoinSchema, 'market data');
      const byId = new Map(coins.map((c) => [c.id, c]));
      const at = this.#clock.now();
      // A coin left out of the answer was read too: otherwise every round would ask again.
      for (const id of batch) this.#readings.set(id, { at, coin: byId.get(id) });
    }
  }

  #report(assets: ReadonlyMap<string, readonly AssetId[]>): PriceReport {
    const prices: Price[] = [];
    const described: AssetInfo[] = [];
    for (const [id, held] of assets) {
      const reading = this.#readings.get(id);
      if (reading?.coin === undefined) continue;
      const { symbol, name, image, current_price: usd } = reading.coin;
      const provenance: Provenance = { source: this.id, fetchedAt: new Date(reading.at) };
      for (const assetId of held) {
        if (usd !== null && usd !== undefined) prices.push({ assetId, usd: decimalFromNumber(usd), provenance });
        described.push({
          assetId,
          symbol: symbol?.toUpperCase(),
          name: name ?? undefined,
          logoUrl: image ?? undefined,
          provenance,
        });
      }
    }
    return { prices, assets: described };
  }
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
  readonly #access: CoinGeckoAccess;
  readonly #unknown = new Set<string>();

  constructor(access: CoinGeckoAccess) {
    this.#access = access;
  }

  async describe(coins: readonly TickerCoin[]): Promise<TickerCoinInfo[]> {
    const wanted = new Map(coins.filter((c) => !this.#unknown.has(c.symbol)).map((c) => [c.symbol.toLowerCase(), c]));
    const out: TickerCoinInfo[] = [];
    const symbols = [...wanted.keys()];
    for (let i = 0; i < symbols.length; i += MAX_SYMBOLS_PER_REQUEST) {
      const batch = symbols.slice(i, i + MAX_SYMBOLS_PER_REQUEST);
      const query = new URLSearchParams({ vs_currency: 'usd', symbols: batch.join(','), include_tokens: 'top' });
      const found = await readList(this.#access, `coins/markets?${query.toString()}`, MarketCoinSchema, 'market data');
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
