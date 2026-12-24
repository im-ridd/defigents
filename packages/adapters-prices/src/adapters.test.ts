import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, decimal, evmChainId, nativeAssetId, type AssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describePriceProviderContract,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HIVE, STEEM } from '@defigents/graphene';
import { BTC } from '@defigents/bitcoin';
import { SOL, splToken } from '@defigents/solana';
import { jettonToken, TON } from '@defigents/ton';
import { trc20Token, TRX } from '@defigents/tron';
import { CoinGeckoPrices, CoinGeckoTickers } from './coingecko.ts';
import { DefiLlamaPriceHistory, DefiLlamaPrices, llamaKey } from './defillama.ts';
import { JupiterPrices } from './jupiter.ts';
import {
  HISTORY_REQUESTS,
  PRICE_ASSETS,
  SOLANA_PRICE_ASSETS,
  UNKNOWN_SPL_TOKEN,
  UNKNOWN_TOKEN,
} from './test-assets.ts';

const KNOWN = PRICE_ASSETS.filter((a) => a !== UNKNOWN_TOKEN);
const ETH_ARBITRUM = nativeAssetId(evmChainId(42161), 60);
const USDC_BASE = assetId(evmChainId(8453), 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');

function fixture(name: string): RecordedExchange[] {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8')) as RecordedExchange[];
}

function http(service: string, fetch: FetchFn, clock: Clock): HttpClient {
  return new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock }), { fetch });
}

const llama = (fetch: FetchFn, clock: Clock): DefiLlamaPrices =>
  new DefiLlamaPrices({ http: http('defillama', fetch, clock), clock });
const jupiter = (fetch: FetchFn, clock: Clock): JupiterPrices =>
  new JupiterPrices({ http: http('jupiter', fetch, clock), clock });
const gecko = (fetch: FetchFn, clock: Clock): CoinGeckoPrices =>
  new CoinGeckoPrices({ apiKey: TEST_API_KEY, http: http('coingecko', fetch, clock), clock });

/**
 * A CoinGecko of a few coins, each a token of Ethereum at 2 dollars, that notes what it is asked.
 * Its list writes the addresses in capitals, and its prices can leave a coin out.
 */
function smallGecko(
  size: number,
  leftOut?: string,
): { fetch: FetchFn; asked: string[]; token: (n: number) => AssetId } {
  const address = (n: number): string => (n + 10).toString(16).padStart(40, '0');
  const asked: string[] = [];
  const answer = (path: string, ids: readonly string[]): unknown => {
    if (path === 'asset_platforms') return [{ id: 'ethereum', chain_identifier: 1, native_coin_id: 'ethereum' }];
    if (path === 'coins/markets') return ids.filter((id) => id !== leftOut).map((id) => ({ id, current_price: 2 }));
    return Array.from({ length: size }, (_, n) => ({
      id: `coin-${String(n)}`,
      platforms: { ethereum: `0x${address(n).toUpperCase()}` },
    }));
  };
  const fetch: FetchFn = (url) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace('/api/v3/', '');
    const ids = searchParams.get('ids');
    asked.push(ids === null ? path : `${path} ${ids}`);
    return Promise.resolve(Response.json(answer(path, ids?.split(',') ?? [])));
  };
  return { fetch, asked, token: (n) => assetId(evmChainId(1), 'erc20', `0x${address(n)}`) };
}

describePriceProviderContract('DefiLlamaPrices', {
  create: llama,
  unsupportedChain: evmChainId(424_242),
  cases: [
    { name: 'natives and tokens', assets: PRICE_ASSETS, fixtures: fixture('defillama.json'), expectPriced: KNOWN },
  ],
});

describePriceProviderContract('CoinGeckoPrices', {
  create: gecko,
  unsupportedChain: evmChainId(424_242),
  cases: [
    { name: 'natives and tokens', assets: PRICE_ASSETS, fixtures: fixture('coingecko.json'), expectPriced: KNOWN },
  ],
});

describePriceProviderContract('JupiterPrices', {
  create: jupiter,
  unsupportedChain: evmChainId(1),
  cases: [
    {
      name: 'SOL and SPL tokens',
      assets: SOLANA_PRICE_ASSETS,
      fixtures: fixture('jupiter.json'),
      expectPriced: SOLANA_PRICE_ASSETS.filter((a) => a !== UNKNOWN_SPL_TOKEN),
    },
  ],
});

describe('JupiterPrices', () => {
  it('describes native SOL as Solana, with the logo of its wrapped mint', async () => {
    const report = await jupiter(replayFetch(fixture('jupiter.json')), new ManualClock()).getPrices({
      assets: SOLANA_PRICE_ASSETS,
    });
    const sol = report.assets.find((a) => a.assetId === SOL);
    expect(sol).toMatchObject({ symbol: 'SOL', name: 'Solana' });
    expect(sol?.logoUrl).toMatch(/^https:\/\//);
    expect(sol?.decimals).toBeUndefined();
    const usdc = report.assets.find((a) => a.assetId === splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'));
    expect(usdc).toMatchObject({ symbol: 'USDC', decimals: 6, spam: false });
  });

  it('keeps the metadata but not the price of a token with a thin pool', async () => {
    const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const body = [
      { id: mint, symbol: 'THIN', name: 'Thin', icon: 'https://example.test/t.png', usdPrice: 42, liquidity: 10 },
    ];
    const report = await jupiter(constantFetch(200, body), new ManualClock()).getPrices({ assets: [splToken(mint)] });
    expect(report.prices).toEqual([]);
    expect(report.assets[0]).toMatchObject({ symbol: 'THIN', logoUrl: 'https://example.test/t.png' });
  });
});

describe('DefiLlamaPrices', () => {
  it('prices the same native coin once per chain and leaves unknown tokens to the next provider', async () => {
    const report = await llama(replayFetch(fixture('defillama.json')), new ManualClock()).getPrices({
      assets: PRICE_ASSETS,
    });
    const usd = new Map(report.prices.map((p) => [p.assetId, p.usd]));
    expect(usd.get(ETH_ARBITRUM)).toBe(usd.get(nativeAssetId(evmChainId(1), 60)));
    expect(usd.has(UNKNOWN_TOKEN)).toBe(false);
    // Native coins get their symbol (Helius, for one, does not describe SOL), never decimals.
    expect(report.assets.find((a) => a.assetId === SOL)).toEqual(expect.objectContaining({ symbol: 'SOL' }));
    expect(report.assets.find((a) => a.assetId === SOL)?.decimals).toBeUndefined();
    // Tokens get decimals and DefiLlama's icon, never its (often lowercase) symbol.
    const usdc = report.assets.find((a) => a.assetId === USDC_BASE);
    expect(usdc?.symbol).toBeUndefined();
    expect(usdc).toMatchObject({
      decimals: 6,
      logoUrl: 'https://token-icons.llamao.fi/icons/tokens/8453/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913?h=64&w=64',
    });
  });

  it('skips a malformed coin instead of losing the whole batch (negative price seen live)', async () => {
    const body = {
      coins: {
        'coingecko:ethereum': { price: 3000.5, symbol: 'ETH', confidence: 0.99 },
        'base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': { price: -59370.7, decimals: 6, confidence: 0.98 },
      },
    };
    const report = await llama(constantFetch(200, body), new ManualClock()).getPrices({
      assets: [ETH_ARBITRUM, USDC_BASE],
    });
    expect(report.prices.map((p) => [p.assetId, p.usd])).toEqual([[ETH_ARBITRUM, '3000.5']]);
  });

  it('sends case-sensitive addresses as they are', async () => {
    const urls: string[] = [];
    const fetch: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(new Response(JSON.stringify({ coins: {} }), { status: 200 }));
    };
    await llama(fetch, new ManualClock()).getPrices({
      assets: [splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')],
    });
    expect(urls[0]).toContain('solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  });

  it('builds DefiLlama keys from CAIP-19 ids', () => {
    expect(llamaKey(ETH_ARBITRUM)).toBe('coingecko:ethereum');
    expect(llamaKey(USDC_BASE)).toBe('base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
    expect(llamaKey(nativeAssetId(evmChainId(424_242), 60))).toBeUndefined();
  });

  it('builds keys for Solana, Steem and Hive assets', () => {
    expect(llamaKey(SOL)).toBe('coingecko:solana');
    expect(llamaKey(splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'))).toBe(
      'solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    );
    expect([STEEM.native, STEEM.dollar, HIVE.native, HIVE.dollar].map(llamaKey)).toEqual([
      'coingecko:steem',
      'coingecko:steem-dollars',
      'coingecko:hive',
      'coingecko:hive_dollar',
    ]);
  });

  it('builds keys for TON and jettons (raw address for DefiLlama)', () => {
    expect(llamaKey(TON)).toBe('coingecko:the-open-network');
    const usdt = jettonToken('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs');
    expect(usdt && llamaKey(usdt)).toBe('ton:0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe');
  });

  it('builds keys for Bitcoin and Tron assets', () => {
    expect(llamaKey(BTC)).toBe('coingecko:bitcoin');
    expect(llamaKey(TRX)).toBe('coingecko:tron');
    expect(llamaKey(trc20Token('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'))).toBe('tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
  });
});

describe('CoinGeckoPrices', () => {
  it('returns names and logos along with prices', async () => {
    const report = await gecko(replayFetch(fixture('coingecko.json')), new ManualClock()).getPrices({
      assets: PRICE_ASSETS,
    });
    const usdc = report.assets.find((a) => a.assetId === USDC_BASE);
    expect(usdc).toMatchObject({ symbol: 'USDC', name: 'USDC' });
    expect(usdc?.logoUrl).toMatch(/^https:\/\//);
    expect(report.assets.find((a) => a.assetId === ETH_ARBITRUM)?.logoUrl).toMatch(/^https:\/\//);
  });

  it('reads all the coins in one call and gives that reading again for almost an hour', async () => {
    const small = smallGecko(3);
    const clock = new ManualClock();
    const provider = gecko(small.fetch, clock);
    const assets = [small.token(0), small.token(1), small.token(2), UNKNOWN_TOKEN];
    const first = await provider.getPrices({ assets });
    expect(first.prices.map((p) => p.assetId)).toEqual(assets.slice(0, 3));
    expect(small.asked).toEqual(['asset_platforms', 'coins/list', 'coins/markets coin-0,coin-1,coin-2']);
    clock.advance(45 * 60_000);
    expect(await provider.getPrices({ assets })).toEqual(first);
    expect(small.asked).toHaveLength(3);
    clock.advance(15 * 60_000);
    const [next] = (await provider.getPrices({ assets })).prices;
    expect(next?.provenance.fetchedAt.getTime()).toBeGreaterThanOrEqual(clock.now());
    expect(small.asked.slice(3)).toEqual(['coins/markets coin-0,coin-1,coin-2']);
  });

  it('never asks about a token CoinGecko does not list', async () => {
    const small = smallGecko(1);
    const report = await gecko(small.fetch, new ManualClock()).getPrices({ assets: [UNKNOWN_TOKEN] });
    expect(report).toEqual({ prices: [], assets: [] });
    expect(small.asked).toEqual(['asset_platforms', 'coins/list']);
  });

  it('reads a new token together with the others, so that they fall due together', async () => {
    const small = smallGecko(2);
    const clock = new ManualClock();
    const provider = gecko(small.fetch, clock);
    await provider.getPrices({ assets: [small.token(0)] });
    clock.advance(30 * 60_000);
    const both = { assets: [small.token(0), small.token(1)] };
    await provider.getPrices(both);
    expect(small.asked.at(-1)).toBe('coins/markets coin-0,coin-1');
    // An hour after the first token was read alone, the reading of both still holds.
    clock.advance(30 * 60_000);
    expect((await provider.getPrices(both)).prices).toHaveLength(2);
    expect(small.asked).toHaveLength(4);
  });

  it('does not ask again before time about a coin left out of the answer', async () => {
    const small = smallGecko(2, 'coin-1');
    const clock = new ManualClock();
    const provider = gecko(small.fetch, clock);
    const both = { assets: [small.token(0), small.token(1)] };
    expect((await provider.getPrices(both)).prices.map((p) => p.assetId)).toEqual([small.token(0)]);
    clock.advance(15 * 60_000);
    expect((await provider.getPrices(both)).prices).toHaveLength(1);
    expect(small.asked).toHaveLength(3);
  });

  it('splits the coins that would make too long an address for one call', async () => {
    const small = smallGecko(150);
    const assets = Array.from({ length: 150 }, (_, i) => small.token(i));
    const report = await gecko(small.fetch, new ManualClock()).getPrices({ assets });
    expect(report.prices).toHaveLength(150);
    expect(small.asked.slice(2).map((call) => call.split(',').length)).toEqual([100, 50]);
  });

  it('reads the list of coins again once a day', async () => {
    const small = smallGecko(1);
    const clock = new ManualClock();
    const provider = gecko(small.fetch, clock);
    const lists = (): number => small.asked.filter((call) => call === 'coins/list').length;
    await provider.getPrices({ assets: [small.token(0)] });
    clock.advance(23 * 3_600_000);
    await provider.getPrices({ assets: [small.token(0)] });
    expect(lists()).toBe(1);
    clock.advance(3_600_000);
    await provider.getPrices({ assets: [small.token(0)] });
    expect(lists()).toBe(2);
  });

  it('refuses an empty list of coins and asks for it again at the next round', async () => {
    const small = smallGecko(1);
    let empty = true;
    const fetch: FetchFn = (url, init) => (empty ? constantFetch(200, [])(url, init) : small.fetch(url, init));
    const provider = gecko(fetch, new ManualClock());
    await expect(provider.getPrices({ assets: [small.token(0)] })).rejects.toThrow('empty coin directory');
    empty = false;
    expect((await provider.getPrices({ assets: [small.token(0)] })).prices).toHaveLength(1);
  });
});

describe('DefiLlamaPriceHistory', () => {
  const history = new DefiLlamaPriceHistory({
    http: new HttpClient(new ProviderGate('defillama', DEFAULT_GATE_POLICY), {
      fetch: replayFetch(fixture('defillama-history.json')),
    }),
  });

  it('gives one price per day, dated at the day it refers to', async () => {
    const [btc, steem, unknown] = HISTORY_REQUESTS;
    if (!btc || !steem || !unknown) throw new Error('missing requests');
    const prices = await history.getDailyPrices(btc);
    expect(prices).toHaveLength(btc.days);
    expect(prices[0]?.provenance.fetchedAt.toISOString()).toBe('2022-05-04T00:00:00.000Z');
    expect(Number(prices[0]?.usd)).toBeGreaterThan(30_000);
    expect(await history.getDailyPrices(steem)).toHaveLength(steem.days);
    expect(await history.getDailyPrices(unknown)).toEqual([]);
  });

  it("reads MATIC's chart before POL replaced it, and POL's after", async () => {
    const urls: string[] = [];
    // One point a day from `start`, at 1 dollar for MATIC and 2 for POL.
    const fetch: FetchFn = (url) => {
      urls.push(url);
      const parsed = new URL(url);
      const key = decodeURIComponent(parsed.pathname.split('/').at(-1) ?? '');
      const start = Number(parsed.searchParams.get('start'));
      const span = Number(parsed.searchParams.get('span'));
      const price = key === 'coingecko:matic-network' ? 1 : 2;
      const prices = Array.from({ length: span }, (_, i) => ({ timestamp: start + i * 86_400 + 60, price }));
      return Promise.resolve(Response.json({ coins: { [key]: { prices } } }));
    };
    const polygon = new DefiLlamaPriceHistory({
      http: new HttpClient(new ProviderGate('defillama', DEFAULT_GATE_POLICY), { fetch }),
    });
    const pol = nativeAssetId(evmChainId(137), 966);
    const prices = await polygon.getDailyPrices({ asset: pol, from: new Date('2023-10-24T00:00:00Z'), days: 4 });
    expect(prices.map((p) => [p.provenance.fetchedAt.toISOString().slice(0, 10), p.usd, p.assetId])).toEqual([
      ['2023-10-24', '1', pol],
      ['2023-10-25', '1', pol],
      ['2023-10-26', '2', pol],
      ['2023-10-27', '2', pol],
    ]);
    expect(urls).toHaveLength(2);
    const old = await polygon.getDailyPrices({ asset: pol, from: new Date('2022-01-01T00:00:00Z'), days: 2 });
    expect(old.map((p) => p.usd)).toEqual(['1', '1']);
    expect(urls[2]).toContain('coingecko:matic-network');
  });
});

describe('CoinGeckoTickers', () => {
  const tickers = (fetch: FetchFn): CoinGeckoTickers =>
    new CoinGeckoTickers({ apiKey: TEST_API_KEY, http: http('coingecko', fetch, new ManualClock()) });
  const coins = (zec: string) => [
    { symbol: 'NEAR', usd: decimal('3.25') },
    { symbol: 'ZEC', usd: decimal(zec) },
    { symbol: 'NOPEX', usd: decimal('1') },
  ];

  it('names the coins held on an exchange, with their logo, by symbol and price', async () => {
    const found = await tickers(replayFetch(fixture('coingecko-tickers.json'))).describe(coins('905'));
    expect(found.map((f) => [f.symbol, f.name])).toEqual([
      ['NEAR', 'NEAR Protocol'],
      ['ZEC', 'Zcash'],
    ]);
    expect(found[0]?.logoUrl).toMatch(/^https:\/\/coin-images\.coingecko\.com\//);
  });

  it('refuses a coin of the same ticker at another price, and does not ask again for what it could not match', async () => {
    const urls: string[] = [];
    const replay = replayFetch(fixture('coingecko-tickers.json'));
    const provider = tickers((url, init) => {
      urls.push(url);
      return replay(url, init);
    });
    expect((await provider.describe(coins('2'))).map((f) => f.symbol)).toEqual(['NEAR']);
    expect(await provider.describe([{ symbol: 'NOPEX', usd: decimal('1') }])).toEqual([]);
    expect(urls).toHaveLength(1);
  });
});
