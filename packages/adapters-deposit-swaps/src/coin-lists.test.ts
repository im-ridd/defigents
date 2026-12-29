import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  mergeSwapCoins,
  parseAssetId,
  SWAP_OWN_COINS,
  type AssetId,
  type DepositSwapQuoter,
  type DepositSwapRefusal,
  type DepositSwapRequest,
  type ListedSwapCoin,
} from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderError, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NearIntentsCoins, trialAmount } from './coin-lists.ts';
import { NEAR_INTENTS_NAMES, NearIntentsQuotes } from './near-intents.ts';
import { POPULAR_TOKENS } from './popular-tokens.ts';
import { quoteAddress } from './public-addresses.ts';
import { RelayCoins } from './relay-coins.ts';
import { RELAY_NAMES, RelayQuotes, RelaySwaps, relayText } from './relay.ts';
import { triedCoins } from './tried-coins.ts';

const FIXTURE = resolve(import.meta.dirname, '../fixtures/coin-lists.json');
const { exchanges } = parsePreciseJson(readFileSync(FIXTURE, 'utf8')) as { exchanges: RecordedExchange[] };
const http = (fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate('list', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), { fetch });

const nearCoins = await new NearIntentsCoins({ http: http(replayFetch(exchanges)) }).list();
const relay = new RelayCoins({ http: http(replayFetch(exchanges)) });
const relayCoins = await relay.list([]);
const WBTC = 'eip155:42161/erc20:0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f' as AssetId;
const find = (coins: readonly ListedSwapCoin[], asset: string): ListedSwapCoin | undefined =>
  coins.find((coin) => coin.asset === asset);

describe('the coins NEAR Intents lists', () => {
  it('have the names the code already uses, and its decimals', () => {
    for (const [asset, name] of NEAR_INTENTS_NAMES) expect(find(nearCoins, asset)?.name, asset).toBe(name);
    expect(mergeSwapCoins([], [{ provider: 'near-intents', coins: nearCoins }]).conflicts).toEqual([]);
  });

  it('leave out the retired ones and the networks whose addresses we cannot check', async () => {
    // Listed twice, the retired entry first.
    expect(find(nearCoins, 'eip155:56/slip44:714')).toMatchObject({ symbol: 'BNB', name: 'nep141:bnb.omdep.near' });
    expect(nearCoins.filter((coin) => /deprecated|omni\)/iu.test(coin.symbol))).toEqual([]);
    const coin = { symbol: 'COIN', decimals: 6, contractAddress: null };
    const list = [
      { ...coin, assetId: 'one', blockchain: 'aleo' },
      { ...coin, assetId: 'two', blockchain: 'xrp' },
    ];
    const near = new NearIntentsCoins({ http: http(constantFetch(200, list)) });
    expect((await near.list()).map(({ name }) => name)).toEqual(['two']);
  });

  it('have NEAR as what arrives, never to be sent: only its token is taken', () => {
    const { near, strk } = SWAP_OWN_COINS;
    expect(find(nearCoins, near)).toMatchObject({ symbol: 'NEAR', name: 'nep141:wrap.near', takesDeposits: false });
    expect(find(nearCoins, 'near:mainnet/nep141:usdt.tether-token.near')).toMatchObject({ takesDeposits: true });
    expect(find(nearCoins, strk)).toMatchObject({ symbol: 'STRK', network: 'Starknet', takesDeposits: true });
    const tokens = nearCoins.filter((coin) => coin.network === 'Starknet').map((coin) => coin.symbol);
    expect(tokens).toEqual(expect.arrayContaining(['SOL', 'XRP', 'ZEC']));
  });

  it('have XRP both ways, and the coins of Stellar only to receive: a deposit there needs a memo', () => {
    const { xrp, xlm } = SWAP_OWN_COINS;
    expect(find(nearCoins, xrp)).toMatchObject({ symbol: 'XRP', network: 'XRP Ledger', takesDeposits: true });
    expect(find(nearCoins, xlm)).toMatchObject({ symbol: 'XLM', network: 'Stellar', takesDeposits: false });
    const usdc = 'stellar:pubnet/asset:USDC-GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
    expect(find(nearCoins, usdc)).toMatchObject({ symbol: 'USDC', decimals: 7, takesDeposits: false });
  });

  it('are those of the networks that only it has too, with their tokens', () => {
    const { sui, apt, ada, zec, bch, dash } = SWAP_OWN_COINS;
    const symbols = [sui, apt, ada, zec, bch, dash].map((asset) => find(nearCoins, asset)?.symbol);
    expect(symbols).toEqual(['SUI', 'APT', 'ADA', 'ZEC', 'BCH', 'DASH']);
    const tokens = nearCoins.filter((coin) => coin.network === 'Sui' || coin.network === 'Aptos');
    expect(tokens.map((coin) => `${coin.symbol} on ${coin.network}`)).toContain('USDC on Sui');
    expect(tokens.length).toBeGreaterThan(10);
    expect(tokens.find((coin) => coin.symbol === 'USDC' && coin.network === 'Sui')?.asset).toMatch(
      /^sui:mainnet\/token:0x[0-9a-f]{64}%3A%3Ausdc%3A%3AUSDC$/u,
    );
  });
});

describe('the coins Relay lists', () => {
  it('have the names the code already uses, and its decimals', () => {
    for (const [asset, name] of RELAY_NAMES) {
      expect(find(relayCoins, asset)?.name.toLowerCase(), asset).toBe(relayText(name).toLowerCase());
    }
    expect(mergeSwapCoins([], [{ provider: 'relay', coins: relayCoins }]).conflicts).toEqual([]);
  });

  it('are the same coins of the other list when the contract is the same', () => {
    const lists = [
      { provider: 'near-intents', coins: nearCoins },
      { provider: 'relay', coins: relayCoins },
    ];
    const { coins, conflicts } = mergeSwapCoins([], lists);
    expect(conflicts).toEqual([]);
    expect(find(relayCoins, 'eip155:56/slip44:714')).toBeUndefined();
    expect(coins.find((coin) => coin.asset === 'eip155:100/slip44:700')?.offeredBy).toEqual(['near-intents', 'relay']);
  });

  it('leave out the networks without a deposit address, and those of the exchanges', () => {
    const networks = new Set(relayCoins.map((coin) => coin.network));
    expect(['Eclipse', 'Hyperliquid', 'XRP'].filter((name) => networks.has(name))).toEqual([]);
    expect(networks).toContain('Arc');
  });

  it('are not said to be delivered when it finds no way to buy them', () => {
    const paxg = find(relayCoins, 'eip155:1/erc20:0x45804880de22913dafe09f4980848ece6ecbaf78');
    expect(paxg?.delivers ?? false).toBe(false);
    expect(find(relayCoins, WBTC)?.delivers).toBe(true);
    expect(relayCoins.filter((coin) => !coin.delivers).length).toBeLessThan(9);
  });

  it('get their logos, and those of tokens it does not list', async () => {
    const eth = find(relayCoins, DEPOSIT_SWAP_COINS.eth.asset);
    expect(eth?.logoUrl).toMatch(/^https:/u);
    const asset = DEPOSIT_SWAP_COINS.usdcArbitrum.asset;
    const usdc = { chainId: 42161, symbol: 'USDC', decimals: 6 };
    const body = [
      { ...usdc, address: asset.split(':').at(-1), metadata: { logoURI: 'https://logo.test/usdc.png' } },
      { ...usdc, address: '0x1', metadata: null },
    ];
    const describing = new RelayCoins({ http: http(constantFetch(200, body)) });
    expect(await describing.logos([asset, DEPOSIT_SWAP_COINS.ltc.asset])).toEqual(
      new Map([[asset, 'https://logo.test/usdc.png']]),
    );
  });
});

/** A service that answers a trial with the outcome given: a refusal, an outage, or a price. */
function quoterThat(answer: (request: DepositSwapRequest) => DepositSwapRefusal | 'down' | 'price'): DepositSwapQuoter {
  return {
    id: 'near-intents',
    takesAppFee: false,
    supports: () => true,
    quote: (request) => {
      const outcome = answer(request);
      if (outcome === 'down') return Promise.reject(new ProviderError('near', 'transient', 'down'));
      if (outcome !== 'price') return Promise.reject(new DepositSwapRefusedError(outcome, 'no'));
      const { sell, buy, amount } = request;
      return Promise.resolve({
        provider: 'near-intents',
        sell,
        buy,
        sellAmount: amount,
        expectedBuy: 1n,
        minBuy: 1n,
        appFeeBps: 0,
        seconds: 1,
        expiresAt: new Date(0),
      });
    },
  };
}

describe('the coins that NEAR Intents really swaps', () => {
  const { usdcArbitrum, btc, eth, sol, ltc } = DEPOSIT_SWAP_COINS;
  const some = [btc, eth, sol, ltc].flatMap(({ asset }) => find(nearCoins, asset) ?? []);
  const outcome = async (
    answer: (request: DepositSwapRequest) => DepositSwapRefusal | 'down' | 'price',
    amount: bigint | undefined = 1n,
  ): Promise<string[]> => {
    const tried = await triedCoins('near', quoterThat(answer), some, () => amount);
    return tried
      .toSorted((a, b) => a.symbol.localeCompare(b.symbol))
      .map((c) => `${c.symbol}${c.delivers ? ' in' : ''}${c.takesDeposits ? ' out' : ''}`);
  };

  it('are tried one way and the other, and a small amount is no refusal', async () => {
    const answers = await outcome(({ sell, buy }) => {
      if (sell === btc.asset) return 'no-route';
      if (buy === eth.asset || sell === eth.asset) return 'rejected';
      return buy === sol.asset ? 'too-small' : 'price';
    });
    expect(answers).toEqual(['BTC in', 'ETH', 'LTC in out', 'SOL in out']);
  });

  it('are tried against a second coin before they are given up, and not sent without a price', async () => {
    const refusing = await outcome(({ sell, buy }) =>
      sell === usdcArbitrum.asset || buy === usdcArbitrum.asset ? 'no-route' : 'price',
    );
    expect(refusing).toEqual(['BTC in out', 'ETH in out', 'LTC in out', 'SOL in out']);
    const quoter = quoterThat(() => 'price');
    expect((await triedCoins('near', quoter, some, () => undefined)).some((c) => c.takesDeposits)).toBe(false);
  });

  it('are not known when the service is in trouble: the coins it had stay', async () => {
    await expect(outcome(() => 'down')).rejects.toMatchObject({ kind: 'transient' });
    await expect(outcome(() => 'rejected')).rejects.toMatchObject({ kind: 'transient' });
  });

  it('replace what the list says, each tried with about a hundred dollars', async () => {
    const amounts = new Map<string, bigint>();
    const listing = new NearIntentsCoins({
      http: http(replayFetch(exchanges)),
      quoterOf: () =>
        quoterThat(({ sell, amount }) => {
          amounts.set(sell, amount);
          return sell === ltc.asset ? 'no-route' : 'price';
        }),
    });
    const coins = await listing.list();
    expect(coins).toHaveLength(nearCoins.length);
    expect(find(coins, ltc.asset)).toMatchObject({ delivers: true, takesDeposits: false });
    // A bitcoin is between 10,000 and a million dollars.
    expect(amounts.get(btc.asset)).toBeGreaterThan(10_000n);
    expect(amounts.get(btc.asset)).toBeLessThan(1_000_000n);
    expect([trialAmount(2, 6), trialAmount(0, 6), trialAmount(null, 6), trialAmount(1e9, 0)]).toEqual([
      50_000_000n,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('what Relay takes at a deposit address', () => {
  const taken = (coins: readonly ListedSwapCoin[]): Set<string> =>
    new Set(coins.filter((coin) => coin.takesDeposits).map((coin) => coin.asset));

  it('is the coins of the code and a few more, never all that it delivers', () => {
    const takes = taken(relayCoins);
    expect([...RELAY_NAMES.keys()].filter((asset) => !takes.has(asset))).toEqual([]);
    // POL on Polygon, WBTC and ARB on Arbitrum: received, not sent.
    for (const asset of [
      'eip155:137/slip44:966',
      WBTC,
      'eip155:42161/erc20:0x912ce59144191c1204e64559fe8253a0e49e6548',
    ]) {
      expect(find(relayCoins, asset), asset).toMatchObject({ takesDeposits: false });
    }
    const received = nearCoins.filter((coin) => !coin.takesDeposits).map((coin) => `${coin.symbol} on ${coin.network}`);
    expect(received.toSorted((a, b) => a.localeCompare(b))).toEqual([
      'NEAR on NEAR',
      'USDC on Stellar',
      'XLM on Stellar',
    ]);
  });

  it('is the only thing it quotes or opens a swap from', async () => {
    const { usdcEthereum } = DEPOSIT_SWAP_COINS;
    const names = (asset: AssetId): string | undefined => find(relayCoins, asset)?.name;
    const client = http(() => Promise.reject(new Error('asked')));
    const request = { sell: WBTC, buy: usdcEthereum.asset, amount: 1n, recipient: 'a', refundTo: 'b', appFeeBps: 0 };
    const quotes = new RelayQuotes({ http: client, names });
    const swaps = new RelaySwaps({ http: client, names });
    for (const service of [quotes, swaps]) {
      expect(service.supports(WBTC, usdcEthereum.asset)).toBe(false);
      expect(service.supports(usdcEthereum.asset, WBTC)).toBe(true);
    }
    await expect(quotes.quote(request)).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(swaps.open(request)).rejects.toMatchObject({ reason: 'unsupported' });
    expect(new RelayQuotes({ http: client, names, takes: () => true }).supports(WBTC, usdcEthereum.asset)).toBe(true);
  });
});

describe('the tokens Relay does not list', () => {
  const arbitrum = parseAssetId(WBTC).chainId;

  it('are there when many look for them, each with the symbol we give it', () => {
    const recorded = new Set(relayCoins.map((coin) => coin.network));
    const popular = [...POPULAR_TOKENS].flatMap(([chain, tokens]) =>
      Object.entries(tokens).map(([symbol, contract]) => ({ symbol, name: `${String(chain)}:${contract}` })),
    );
    expect(popular.length).toBeGreaterThan(90);
    const byName = new Map(relayCoins.map((coin) => [coin.name.toLowerCase(), coin]));
    const missing = popular.filter(({ name }) => !byName.has(name.toLowerCase()));
    // The fixture has only some of the networks.
    expect(recorded).not.toContain('Optimism');
    expect(missing.every(({ name }) => /^(?:10|56|43114):/u.test(name))).toBe(true);
    for (const { symbol, name } of popular) {
      const coin = byName.get(name.toLowerCase());
      // One already in Relay's own list keeps the symbol it has there.
      if (coin) expect(coin.symbol.toLowerCase(), name).toBe(symbol.toLowerCase());
      if (coin) expect(coin.verified, name).toBe(true);
    }
  });

  it('are found by name on one network, and by contract on any', async () => {
    const wbtc = {
      asset: WBTC,
      symbol: 'WBTC',
      decimals: 8,
      network: 'Arbitrum',
      verified: true,
      takesDeposits: false,
    };
    expect(await relay.find('wbtc', arbitrum)).toMatchObject([{ ...wbtc, fullName: 'Wrapped BTC' }]);
    expect(await relay.find('0x2F2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', null)).toMatchObject([wbtc]);
    const pepes = await relay.find('pepe', null);
    expect(pepes.length).toBeGreaterThan(5);
    expect(pepes.every((coin) => coin.verified)).toBe(true);
  });

  it('are found without a logo when Relay does not vouch for them', async () => {
    const [coin] = await relay.find('0x23ef53ba022a887f91a4f41f6e3703914def0c84', null);
    expect(coin).toMatchObject({ symbol: 'PEPE', verified: false, logoUrl: null, decimals: 9 });
  });

  it('are not searched where Relay swaps only some tokens', async () => {
    expect(await relay.find('usdt', parseAssetId(DEPOSIT_SWAP_COINS.usdtTron.asset).chainId)).toEqual([]);
  });

  it('are described one at a time, and stay in the list once known', async () => {
    const token = { chainId: 42161, address: `0x${'ab'.repeat(20)}`, symbol: 'ODD', decimals: 4, metadata: null };
    const asset = `eip155:42161/erc20:${token.address}` as AssetId;
    const asked: unknown[] = [];
    const replay = replayFetch(exchanges);
    const client = http(async (url, init) => {
      const body = typeof init.body === 'string' ? init.body : '';
      if (!body.includes(token.address)) return replay(url, init);
      asked.push(JSON.parse(body));
      // An answer told badly does not take the others with it.
      return constantFetch(200, [{ chainId: 'odd' }, token])(url, init);
    });
    const coins = new RelayCoins({ http: client });
    expect(await coins.describe(asset)).toMatchObject({ asset, symbol: 'ODD', decimals: 4, verified: false });
    expect(await coins.describe('bip122:000000000019d6689c085ae165831e93/slip44:0' as AssetId)).toBeUndefined();
    expect(asked).toHaveLength(1);
    // Its list has it, but it finds no way to buy it.
    const quoterOf = () => quoterThat(() => 'no-route');
    expect(await new RelayCoins({ http: client, quoterOf }).describe(asset)).toBeUndefined();
  });
});

describe('a list that cannot be used', () => {
  it('is an outage, never an empty list', async () => {
    const near = new NearIntentsCoins({ http: http(constantFetch(200, [])) });
    await expect(near.list()).rejects.toMatchObject({ kind: 'invalid-response' });
    const empty = new RelayCoins({ http: http(constantFetch(200, { chains: [] })) });
    await expect(empty.list([])).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});

describe('a coin of the lists', () => {
  const asset = 'eip155:8453/slip44:60' as AssetId;
  const { btc } = DEPOSIT_SWAP_COINS;

  it('is quoted once its name is known', () => {
    const client = http(constantFetch(200, {}));
    for (const Quotes of [NearIntentsQuotes, RelayQuotes]) {
      expect(new Quotes({ http: client }).supports(btc.asset, asset)).toBe(false);
      const names = (wanted: AssetId): string | undefined => (wanted === asset ? '8453:0x0' : undefined);
      expect(new Quotes({ http: client, names }).supports(btc.asset, asset)).toBe(true);
    }
  });

  it('has a public address to be quoted for, on every network of the lists', () => {
    for (const coin of [...nearCoins, ...relayCoins]) expect(quoteAddress(coin.asset), coin.asset).toBeDefined();
  });
});
