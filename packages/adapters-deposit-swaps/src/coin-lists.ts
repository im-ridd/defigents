import {
  decimal,
  divideDecimals,
  type AssetId,
  type ChainId,
  type ListedSwapCoin,
  type SwapCoinLister,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { NEAR_INTENTS_API } from './near-intents.ts';
import { coinOn, nearIntentsNetwork, networkName, ownCoinLogo } from './networks.ts';
import { readAnswer, unitsDown } from './shared.ts';
import { TRIAL_USD, triedCoins, type QuoterOf } from './tried-coins.ts';

/** The public lists of the coins each service swaps (docs/piani/fase-swap-4.md). */

/** What a list may hold as a symbol: anything longer or stranger is not shown. */
const SYMBOL = /^[\p{L}\p{N}\p{P}\p{S}]{1,20}$/u;
const MAX_DECIMALS = 36;
/** Symbols and contracts of coins the service is taking away. */
const RETIRED = /deprecated/iu;
const PRICE_PLACES = 18;

/** A coin as a list tells it, before it has an id of ours. */
export interface Entry {
  readonly chain: ChainId | undefined;
  readonly network: string | undefined;
  /** Null for the network's own coin. */
  readonly contract: string | null;
  readonly symbol: string;
  readonly decimals: number;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly takesDeposits: boolean;
  readonly verified: boolean;
}

/** About a hundred dollars of a coin in its units; undefined without a price. */
export function trialAmount(priceUsd: number | null | undefined, decimals: number): bigint | undefined {
  if (!priceUsd || priceUsd < 0) return undefined;
  const coins = divideDecimals(decimal(String(TRIAL_USD)), decimal(priceUsd.toFixed(PRICE_PLACES)), decimals);
  const units = coins === undefined ? 0n : unitsDown(coins, decimals);
  return units > 0n ? units : undefined;
}

/** Undefined for a coin we cannot name, or do not want. */
export function coinOf(entry: Entry): ListedSwapCoin | undefined {
  const { chain, network, contract, symbol, decimals, name, takesDeposits, verified } = entry;
  if (chain === undefined || network === undefined || !SYMBOL.test(symbol) || RETIRED.test(symbol)) return undefined;
  const asset = coinOn(chain, contract);
  if (asset === undefined) return undefined;
  const logoUrl = entry.logoUrl ?? (contract === null ? ownCoinLogo(chain) : null);
  return { asset, symbol, decimals, network, name, logoUrl, delivers: true, takesDeposits, verified };
}

/** The coins of a list, each once: the first entry of a coin is the one in use. An empty list is not an answer. */
export function coinsOf(service: string, entries: readonly Entry[]): readonly ListedSwapCoin[] {
  const coins = new Map<AssetId, ListedSwapCoin>();
  for (const coin of entries.map(coinOf)) {
    if (coin !== undefined && !coins.has(coin.asset)) coins.set(coin.asset, coin);
  }
  if (coins.size === 0) throw new ProviderError(service, 'invalid-response', 'a list without coins');
  return [...coins.values()];
}

export const Decimals = z.number().int().min(0).max(MAX_DECIMALS);
const Tokens = z.array(
  z.object({
    assetId: z.string().min(1).max(200),
    blockchain: z.string(),
    symbol: z.string(),
    decimals: Decimals,
    contractAddress: z.string().nullish(),
    /** Dollars, only to try a sensible amount. */
    price: z.number().nullish(),
  }),
);

export interface CoinListOptions {
  readonly id?: string;
  readonly http: HttpClient;
  /** With it a coin is listed only for what the service does with it now; without, for what the list says. */
  readonly quoterOf?: QuoterOf | undefined;
}

/**
 * NEAR in the form of a token. What is withdrawn arrives as plain NEAR, but only the token is said to be taken as a
 * deposit: plain NEAR sent there may not be seen, so it can only be received.
 */
const WRAPPED_NEAR = 'nep141:wrap.near';
/** What is sent here needs a memo too, and is lost without: these coins can only be received (ADR 0056, section 4). */
const MEMO_NETWORK = 'stellar';

type Told = z.infer<typeof Tokens>[number];

/** Every token NEAR Intents vouches for, as it tells them. */
export const nearIntentsTokens = async (http: HttpClient): Promise<readonly Told[]> =>
  readAnswer(http.service, Tokens, await http.json({ url: `${NEAR_INTENTS_API}/v0/tokens` }), 'coins');
/** Its wrapped coin is the coin itself to whoever receives it. */
export const nearIntentsSymbol = ({ assetId, symbol }: Told): string => (assetId === WRAPPED_NEAR ? 'NEAR' : symbol);

const isTaken = ({ assetId, blockchain }: Told): boolean => assetId !== WRAPPED_NEAR && blockchain !== MEMO_NETWORK;

function contractOf({ assetId, blockchain, symbol, contractAddress }: Told): string | null {
  if (assetId === WRAPPED_NEAR || !contractAddress) return null;
  // A token of Stellar is its name and who issues it, who may issue others.
  return blockchain === MEMO_NETWORK ? `${symbol}-${contractAddress}` : contractAddress;
}

export class NearIntentsCoins implements SwapCoinLister {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #quoterOf: QuoterOf | undefined;

  constructor(options: CoinListOptions) {
    this.id = options.id ?? 'near-intents';
    this.#http = options.http;
    this.#quoterOf = options.quoterOf;
  }

  async list(): Promise<readonly ListedSwapCoin[]> {
    const { service } = this.#http;
    const tokens = await nearIntentsTokens(this.#http);
    const entries = tokens.map((token): Entry => {
      const { assetId: name, blockchain, decimals } = token;
      const chain = nearIntentsNetwork(blockchain);
      return {
        chain,
        network: chain && networkName(chain),
        contract: contractOf(token),
        symbol: nearIntentsSymbol(token),
        decimals,
        name,
        logoUrl: null,
        takesDeposits: isTaken(token),
        verified: true,
      };
    });
    const coins = coinsOf(service, entries);
    if (this.#quoterOf === undefined) return coins;
    const names = new Map(coins.map((coin) => [coin.asset, coin.name]));
    const prices = new Map(tokens.map((token) => [token.assetId, token.price]));
    const quoter = this.#quoterOf((asset) => names.get(asset));
    return triedCoins(service, quoter, coins, (coin) => trialAmount(prices.get(coin.name), coin.decimals));
  }
}
