import type { AssetId, ChainId, ListedSwapCoin, SwapCoinLister, SwapCoinLogos } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { NEAR_INTENTS_API } from './near-intents.ts';
import { coinOn, nearIntentsNetwork, networkName, ownCoinLogo, relayNameOf, relayNetwork } from './networks.ts';
import { RELAY_API, relayText } from './relay.ts';
import { readAnswer } from './shared.ts';

/** The public lists of the coins each service swaps (docs/piani/fase-swap-4.md). */

/** What a list may hold as a symbol: anything longer or stranger is not shown. */
const SYMBOL = /^[\p{L}\p{N}\p{P}\p{S}]{1,20}$/u;
const MAX_DECIMALS = 36;
/** Symbols and contracts of coins the service is taking away. */
const RETIRED = /deprecated/iu;

interface Entry {
  readonly chain: ChainId | undefined;
  readonly network: string | undefined;
  /** Null for the network's own coin. */
  readonly contract: string | null;
  readonly symbol: string;
  readonly decimals: number;
  readonly name: string;
  readonly logoUrl: string | null;
}

function coinOf({ chain, network, contract, symbol, decimals, name, logoUrl }: Entry): ListedSwapCoin | undefined {
  if (chain === undefined || network === undefined || !SYMBOL.test(symbol) || RETIRED.test(symbol)) return undefined;
  const asset = coinOn(chain, contract);
  if (asset === undefined) return undefined;
  const logo = logoUrl ?? (contract === null ? ownCoinLogo(chain) : null);
  return { asset, symbol, decimals, network, name, logoUrl: logo };
}

/** The coins of a list, each once: the first entry of a coin is the one in use. An empty list is not an answer. */
function coinsOf(service: string, entries: readonly Entry[]): readonly ListedSwapCoin[] {
  const coins = new Map<AssetId, ListedSwapCoin>();
  for (const coin of entries.map(coinOf)) {
    if (coin !== undefined && !coins.has(coin.asset)) coins.set(coin.asset, coin);
  }
  if (coins.size === 0) throw new ProviderError(service, 'invalid-response', 'a list without coins');
  return [...coins.values()];
}

const Decimals = z.number().int().min(0).max(MAX_DECIMALS);
const Tokens = z.array(
  z.object({
    assetId: z.string().min(1).max(200),
    blockchain: z.string(),
    symbol: z.string(),
    decimals: Decimals,
    contractAddress: z.string().nullish(),
  }),
);

export interface CoinListOptions {
  readonly id?: string;
  readonly http: HttpClient;
}

export class NearIntentsCoins implements SwapCoinLister {
  readonly id: string;
  readonly #http: HttpClient;

  constructor(options: CoinListOptions) {
    this.id = options.id ?? 'near-intents';
    this.#http = options.http;
  }

  async list(): Promise<readonly ListedSwapCoin[]> {
    const { service } = this.#http;
    const tokens = readAnswer(
      service,
      Tokens,
      await this.#http.json({ url: `${NEAR_INTENTS_API}/v0/tokens` }),
      'coins',
    );
    const entries = tokens.map(({ assetId: name, blockchain, symbol, decimals, contractAddress }): Entry => {
      const chain = nearIntentsNetwork(blockchain);
      const network = chain && networkName(chain);
      return { chain, network, contract: contractAddress ?? null, symbol, decimals, name, logoUrl: null };
    });
    return coinsOf(service, entries);
  }
}

const Logo = z.object({ logoURI: z.string().nullish() }).nullish();
const Currency = z.object({
  address: z.string().nullish(),
  symbol: z.string(),
  decimals: Decimals,
  supportsBridging: z.boolean().nullish(),
  metadata: Logo,
});
const Chains = z.object({
  chains: z.array(
    z.object({
      id: z.number().int().positive(),
      displayName: z.string().min(1).max(40),
      vmType: z.string(),
      disabled: z.boolean(),
      depositEnabled: z.boolean(),
      depositAddressEnabled: z.boolean(),
      tokenSupport: z.string(),
      currency: Currency,
      erc20Currencies: z.array(Currency).nullish(),
      featuredTokens: z.array(Currency).nullish(),
    }),
  ),
});
type RelayChain = z.infer<typeof Chains>['chains'][number];
const Found = z.array(z.object({ chainId: z.number(), address: z.string(), metadata: Logo }));
/** How many tokens Relay describes in one answer. */
const LOGOS_AT_ONCE = 100;

const MAX_URL = 500;
const https = (url: string | null | undefined): string | null =>
  url?.startsWith('https://') && url.length <= MAX_URL ? url : null;
const sameContract = (chain: number, address: string): string => `${String(chain)}:${address.toLowerCase()}`;

function relayEntries(chain: RelayChain): Entry[] {
  const known = relayNetwork(chain.id, chain.vmType);
  const network = known && networkName(known, chain.displayName);
  if (network === undefined || chain.disabled || !chain.depositEnabled || !chain.depositAddressEnabled) return [];
  const own = chain.currency.address;
  // Where only some tokens are served, the others are named but cannot be swapped.
  const tokens = [...(chain.erc20Currencies ?? []), ...(chain.featuredTokens ?? [])].filter(
    (token) => chain.tokenSupport === 'All' || token.supportsBridging === true,
  );
  const logos = new Map(tokens.map((token) => [token.address, https(token.metadata?.logoURI)]));
  return [chain.currency, ...tokens].flatMap(({ address, symbol, decimals, metadata }) => {
    if (address === null || address === undefined) return [];
    const name = relayText({ chain: chain.id, currency: address });
    const logoUrl = https(metadata?.logoURI) ?? logos.get(address) ?? null;
    return [
      { chain: known, network, contract: isOwnCoin(address, own) ? null : address, symbol, decimals, name, logoUrl },
    ];
  });
}

const EVM_OWN_COIN = '0x0000000000000000000000000000000000000000';
/** On some EVM networks the coin that pays the gas is a token with a contract: it keeps it. */
const isOwnCoin = (address: string, own: string | null | undefined): boolean =>
  address === EVM_OWN_COIN || (address === own && !address.startsWith('0x'));

export class RelayCoins implements SwapCoinLister, SwapCoinLogos {
  readonly id: string;
  readonly #http: HttpClient;

  constructor(options: CoinListOptions) {
    this.id = options.id ?? 'relay';
    this.#http = options.http;
  }

  async list(): Promise<readonly ListedSwapCoin[]> {
    const { service } = this.#http;
    const { chains } = readAnswer(service, Chains, await this.#http.json({ url: `${RELAY_API}/chains` }), 'coins');
    return coinsOf(service, chains.flatMap(relayEntries));
  }

  /** The logos Relay knows of these tokens, listed by it or not. */
  async logos(assets: readonly AssetId[]): Promise<ReadonlyMap<AssetId, string>> {
    const tokens = assets.flatMap((asset) => {
      const name = relayNameOf(asset);
      return name === undefined ? [] : [{ asset, name }];
    });
    const logos = new Map<AssetId, string>();
    for (let start = 0; start < tokens.length; start += LOGOS_AT_ONCE) {
      const asked = tokens.slice(start, start + LOGOS_AT_ONCE);
      const body = await this.#http.json({
        url: `${RELAY_API}/currencies/v2`,
        method: 'POST',
        body: { tokens: asked.map(({ name }) => relayText(name)), limit: LOGOS_AT_ONCE },
      });
      const found = new Map(
        readAnswer(this.#http.service, Found, body, 'logos').map((t) => [
          sameContract(t.chainId, t.address),
          https(t.metadata?.logoURI),
        ]),
      );
      for (const { asset, name } of asked) {
        const logo = found.get(sameContract(name.chain, name.currency));
        if (logo) logos.set(asset, logo);
      }
    }
    return logos;
  }
}
