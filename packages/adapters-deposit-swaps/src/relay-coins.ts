import type {
  AssetId,
  ChainId,
  FoundSwapCoin,
  ListedSwapCoin,
  SwapCoinFinder,
  SwapCoinLister,
  SwapCoinLogos,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { coinOf, coinsOf, Decimals, type CoinListOptions, type Entry } from './coin-lists.ts';
import { networkName, relayNameOf, relayNetwork } from './networks.ts';
import { POPULAR_TOKENS } from './popular-tokens.ts';
import { RELAY_API, relayText, type RelayName } from './relay.ts';
import { readAnswer } from './shared.ts';
import { isDelivered, type QuoterOf } from './tried-coins.ts';

/**
 * The coins of Relay (docs/piani/fase-swap-4.md). It delivers nearly any token of its networks, but at a deposit
 * address it takes only a few of each: another one sent there is not swapped, and may not come back.
 */

const Metadata = z.object({ logoURI: z.string().nullish(), verified: z.boolean().nullish() }).nullish();
const Currency = z.object({
  address: z.string().nullish(),
  symbol: z.string(),
  decimals: Decimals,
  supportsBridging: z.boolean().nullish(),
  metadata: Metadata,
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

const Token = z.object({
  chainId: z.number(),
  address: z.string(),
  symbol: z.string(),
  name: z.string().nullish(),
  decimals: Decimals,
  metadata: Metadata,
});
type RelayToken = z.infer<typeof Token>;
/** One token told badly does not take the others with it. */
const Tokens = z.array(z.unknown()).transform((items) =>
  items.flatMap((item) => {
    const token = Token.safeParse(item);
    return token.success ? [token.data] : [];
  }),
);
/** How many tokens Relay describes in one answer. */
const TOKENS_AT_ONCE = 100;
/** No network takes more than some twenty coins at a deposit address: these fit in one answer. */
const CHAINS_AT_ONCE = 5;
/** How many are shown of a search. */
const FOUND = 30;

const MAX_URL = 500;
const https = (url: string | null | undefined): string | null =>
  url?.startsWith('https://') && url.length <= MAX_URL ? url : null;
const sameToken = ({ chain, currency }: RelayName): string => relayText({ chain, currency: currency.toLowerCase() });
const nameOf = (token: RelayToken): RelayName => ({ chain: token.chainId, currency: token.address });

/** A network the Swap page can use. */
interface Network {
  readonly chain: ChainId;
  readonly name: string;
  readonly listed: RelayChain;
}
type Networks = ReadonlyMap<number, Network>;

function networksOf(chains: readonly RelayChain[]): Networks {
  const networks = new Map<number, Network>();
  for (const listed of chains) {
    const chain = relayNetwork(listed.id, listed.vmType);
    const name = chain && networkName(chain, listed.displayName);
    const open = !listed.disabled && listed.depositEnabled && listed.depositAddressEnabled;
    if (chain !== undefined && name !== undefined && open) networks.set(listed.id, { chain, name, listed });
  }
  return networks;
}

/** Elsewhere only some tokens are served: the others have a name but cannot be swapped. */
const swapsAnyToken = ({ listed }: Network): boolean => listed.tokenSupport === 'All';

const EVM_OWN_COIN = '0x0000000000000000000000000000000000000000';
/** On some EVM networks the coin that pays the gas is a token with a contract: it keeps it. */
const isOwnCoin = (address: string, { listed }: Network): boolean =>
  address === EVM_OWN_COIN || (address === listed.currency.address && !address.startsWith('0x'));

type Told = Pick<Entry, 'takesDeposits' | 'verified'> & {
  readonly address: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly logoUrl: string | null;
};
const entryOf = (network: Network, { address, ...told }: Told): Entry => ({
  ...told,
  chain: network.chain,
  network: network.name,
  contract: isOwnCoin(address, network) ? null : address,
  name: relayText({ chain: network.listed.id, currency: address }),
});

/** The coins a network names in the list of the networks. */
function listedEntries(network: Network): Entry[] {
  const { currency, erc20Currencies, featuredTokens } = network.listed;
  const tokens = [...(erc20Currencies ?? []), ...(featuredTokens ?? [])].filter(
    (token) => swapsAnyToken(network) || token.supportsBridging === true,
  );
  const logos = new Map(tokens.map((token) => [token.address, https(token.metadata?.logoURI)]));
  return [currency, ...tokens].flatMap(({ address, symbol, decimals, metadata }) => {
    if (address === null || address === undefined) return [];
    const logoUrl = https(metadata?.logoURI) ?? logos.get(address) ?? null;
    return [entryOf(network, { address, symbol, decimals, logoUrl, takesDeposits: false, verified: true })];
  });
}

/** A token as Relay describes it. The logo of one it does not vouch for could be anybody's: it is left out. */
function tokenEntry(networks: Networks, token: RelayToken): Entry | undefined {
  const network = networks.get(token.chainId);
  if (network === undefined || !swapsAnyToken(network)) return undefined;
  const verified = token.metadata?.verified === true;
  const logoUrl = verified ? https(token.metadata?.logoURI) : null;
  const { address, symbol, decimals } = token;
  return entryOf(network, { address, symbol, decimals, logoUrl, takesDeposits: false, verified });
}

const described = (networks: Networks, token: RelayToken): ListedSwapCoin | undefined => {
  const entry = tokenEntry(networks, token);
  return entry && coinOf(entry);
};

const POPULAR: readonly (RelayName & { readonly symbol: string })[] = [...POPULAR_TOKENS].flatMap(([chain, tokens]) =>
  Object.entries(tokens).map(([symbol, currency]) => ({ chain, currency, symbol })),
);
const POPULAR_SYMBOLS: ReadonlyMap<string, string> = new Map(POPULAR.map((name) => [sameToken(name), name.symbol]));

/**
 * Listed by Relay, that found no way to buy them when each coin of its list was priced once, on 2026-12-29. By hand:
 * its limit on quotes makes a round of all of them last too long to repeat it.
 */
const NOT_DELIVERED: ReadonlySet<string> = new Set([
  // The own coins of Stable, Plume and Tempo, and two tokens of Plume.
  '988:0x0000000000000000000000000000000000000000',
  '98866:0x0000000000000000000000000000000000000000',
  '4217:0x0000000000000000000000000000000000000000',
  '98866:0xdddd73f5df1f0dc31373357beac77545dc5a6f3f',
  '98866:0xea237441c92cae6fc17caaf9a7acb3f953be4bd1',
  // PAXG, XAUT and USDm on Ethereum.
  '1:0x45804880de22913dafe09f4980848ece6ecbaf78',
  '1:0x68749665ff8d2d112fa859aa293f07a622782f38',
  '1:0xec2af1c8b110a61fd9c3fa6a554a031ca9943926',
]);

/** What a contract looks like, on the networks where any token is swapped. */
const CONTRACT = /^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/u;
const MAX_FULL_NAME = 60;

const parts = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** The networks change rarely, and their list is some megabytes: a search uses the ones read lately. */
const NETWORKS_LIFETIME_MS = 6 * 60 * 60 * 1000;

export interface RelayCoinsOptions extends CoinListOptions {
  /** What a deposit address takes depends on who asks. */
  readonly apiKey?: string | undefined;
  readonly clock?: Clock | undefined;
}

export class RelayCoins implements SwapCoinLister, SwapCoinLogos, SwapCoinFinder {
  readonly id: string;
  readonly #http: RelayCoinsOptions['http'];
  readonly #headers: Readonly<Record<string, string>>;
  readonly #clock: Clock;
  readonly #quoterOf: QuoterOf | undefined;
  #read: { readonly at: number; readonly networks: Networks } | undefined;

  constructor(options: RelayCoinsOptions) {
    this.id = options.id ?? 'relay';
    this.#http = options.http;
    this.#headers = options.apiKey === undefined ? {} : { 'x-api-key': options.apiKey };
    this.#clock = options.clock ?? systemClock;
    this.#quoterOf = options.quoterOf;
  }

  async list(known: readonly AssetId[]): Promise<readonly ListedSwapCoin[]> {
    const networks = await this.#readNetworks();
    const names = [...POPULAR, ...known.flatMap((asset) => relayNameOf(asset) ?? [])];
    const [taken, tokens] = await Promise.all([this.#taken(networks), this.#described(names)]);
    const entries = [
      ...[...networks.values()].flatMap(listedEntries),
      ...taken,
      ...tokens.flatMap((token) => {
        const symbol = POPULAR_SYMBOLS.get(sameToken(nameOf(token))) ?? token.symbol;
        return tokenEntry(networks, { ...token, symbol }) ?? [];
      }),
    ];
    const takes = new Set(taken.flatMap((entry) => coinOf(entry)?.asset ?? []));
    return coinsOf(this.#http.service, entries).map((coin) => ({
      ...coin,
      delivers: !NOT_DELIVERED.has(coin.name.toLowerCase()),
      takesDeposits: takes.has(coin.asset),
    }));
  }

  /** The logos Relay knows of these tokens, listed by it or not. */
  async logos(assets: readonly AssetId[]): Promise<ReadonlyMap<AssetId, string>> {
    const asked = assets.flatMap((asset) => {
      const name = relayNameOf(asset);
      return name === undefined ? [] : [{ asset, name }];
    });
    const tokens = await this.#described(asked.map(({ name }) => name));
    const found = new Map(tokens.map((token) => [sameToken(nameOf(token)), https(token.metadata?.logoURI)]));
    return new Map(
      asked.flatMap(({ asset, name }) => {
        const logo = found.get(sameToken(name));
        return logo ? [[asset, logo] as const] : [];
      }),
    );
  }

  async find(text: string, chain: ChainId | null): Promise<readonly FoundSwapCoin[]> {
    const networks = await this.#networks();
    const chainIds = [...networks].flatMap(([id, network]) =>
      swapsAnyToken(network) && (chain === null || network.chain === chain) ? [id] : [],
    );
    if (chainIds.length === 0) return [];
    const wanted = CONTRACT.test(text) ? { address: text } : { term: text, verified: true };
    const tokens = await this.#currencies({ ...wanted, chainIds, limit: FOUND });
    return tokens.flatMap((token) => {
      const coin = described(networks, token);
      const fullName = token.name?.trim().slice(0, MAX_FULL_NAME) ?? '';
      return coin === undefined ? [] : [{ ...coin, fullName: fullName === '' ? null : fullName }];
    });
  }

  async describe(asset: AssetId): Promise<ListedSwapCoin | undefined> {
    const name = relayNameOf(asset);
    if (name === undefined) return undefined;
    const networks = await this.#networks();
    const coins = (await this.#described([name])).map((token) => described(networks, token));
    const coin = coins.find((found) => found?.asset === asset);
    const quoter = coin && this.#quoterOf?.((wanted) => (wanted === asset ? coin.name : undefined));
    // Its list has tokens it finds no way to buy.
    return quoter === undefined || (await isDelivered(quoter, asset)) ? coin : undefined;
  }

  async #networks(): Promise<Networks> {
    const read = this.#read;
    const fresh = read !== undefined && this.#clock.now() - read.at < NETWORKS_LIFETIME_MS;
    return fresh ? read.networks : this.#readNetworks();
  }

  async #readNetworks(): Promise<Networks> {
    const body = await this.#http.json({ url: `${RELAY_API}/chains` });
    const networks = networksOf(readAnswer(this.#http.service, Chains, body, 'coins').chains);
    this.#read = { at: this.#clock.now(), networks };
    return networks;
  }

  async #currencies(body: object): Promise<readonly RelayToken[]> {
    const url = `${RELAY_API}/currencies/v2`;
    const answer = await this.#http.json({ url, method: 'POST', headers: this.#headers, body });
    return readAnswer(this.#http.service, Tokens, answer, 'tokens');
  }

  async #described(names: readonly RelayName[]): Promise<readonly RelayToken[]> {
    const tokens = [...new Set(names.map(relayText))];
    const answers: RelayToken[] = [];
    for (const asked of parts(tokens, TOKENS_AT_ONCE)) {
      answers.push(...(await this.#currencies({ tokens: asked, limit: TOKENS_AT_ONCE })));
    }
    return answers;
  }

  /** What a deposit address takes on each network: Relay swaps these with its own money, so it vouches for them. */
  async #taken(networks: Networks): Promise<readonly Entry[]> {
    const taken: Entry[] = [];
    for (const chainIds of parts([...networks.keys()], CHAINS_AT_ONCE)) {
      const tokens = await this.#currencies({ depositAddressOnly: true, chainIds, limit: TOKENS_AT_ONCE });
      for (const { chainId, address, symbol, decimals, metadata } of tokens) {
        const network = networks.get(chainId);
        const told = { address, symbol, decimals, logoUrl: https(metadata?.logoURI) };
        if (network) taken.push(entryOf(network, { ...told, takesDeposits: true, verified: true }));
      }
    }
    return taken;
  }
}
