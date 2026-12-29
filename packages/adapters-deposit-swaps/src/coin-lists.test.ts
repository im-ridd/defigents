import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS, mergeSwapCoins, SWAP_OWN_COINS, type AssetId, type ListedSwapCoin } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NearIntentsCoins, RelayCoins } from './coin-lists.ts';
import { NEAR_INTENTS_NAMES, NearIntentsQuotes } from './near-intents.ts';
import { quoteAddress } from './public-addresses.ts';
import { RELAY_NAMES, RelayQuotes, relayText } from './relay.ts';

const FIXTURE = resolve(import.meta.dirname, '../fixtures/coin-lists.json');
const { exchanges } = parsePreciseJson(readFileSync(FIXTURE, 'utf8')) as { exchanges: RecordedExchange[] };
const http = (fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate('list', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), { fetch });

const nearCoins = await new NearIntentsCoins({ http: http(replayFetch(exchanges)) }).list();
const relayCoins = await new RelayCoins({ http: http(replayFetch(exchanges)) }).list();
const find = (coins: readonly ListedSwapCoin[], asset: string): ListedSwapCoin | undefined =>
  coins.find((coin) => coin.asset === asset);

describe('the coins NEAR Intents lists', () => {
  it('have the names the code already uses, and its decimals', () => {
    for (const [asset, name] of NEAR_INTENTS_NAMES) expect(find(nearCoins, asset)?.name, asset).toBe(name);
    expect(mergeSwapCoins([], [{ provider: 'near-intents', coins: nearCoins }]).conflicts).toEqual([]);
  });

  it('leave out the retired ones and the networks whose addresses we cannot check', () => {
    // Listed twice, the retired entry first.
    expect(find(nearCoins, 'eip155:56/slip44:714')).toMatchObject({ symbol: 'BNB', name: 'nep141:bnb.omdep.near' });
    expect(nearCoins.filter((coin) => /deprecated|omni\)/iu.test(coin.symbol))).toEqual([]);
    expect(nearCoins.some((coin) => coin.name === 'nep141:xrp.omft.near')).toBe(false);
    expect(nearCoins.some((coin) => coin.name === 'nep141:wrap.near')).toBe(false);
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

  it('get their logos, and those of tokens it does not list', async () => {
    const eth = find(relayCoins, DEPOSIT_SWAP_COINS.eth.asset);
    expect(eth?.logoUrl).toMatch(/^https:/u);
    const asset = DEPOSIT_SWAP_COINS.usdcArbitrum.asset;
    const body = [
      { chainId: 42161, address: asset.split(':').at(-1), metadata: { logoURI: 'https://logo.test/usdc.png' } },
      { chainId: 1, address: '0x1', metadata: null },
    ];
    const relay = new RelayCoins({ http: http(constantFetch(200, body)) });
    expect(await relay.logos([asset, DEPOSIT_SWAP_COINS.ltc.asset])).toEqual(
      new Map([[asset, 'https://logo.test/usdc.png']]),
    );
  });
});

describe('a list that cannot be used', () => {
  it('is an outage, never an empty list', async () => {
    const near = new NearIntentsCoins({ http: http(constantFetch(200, [])) });
    await expect(near.list()).rejects.toMatchObject({ kind: 'invalid-response' });
    const relay = new RelayCoins({ http: http(constantFetch(200, { chains: [] })) });
    await expect(relay.list()).rejects.toMatchObject({ kind: 'invalid-response' });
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
