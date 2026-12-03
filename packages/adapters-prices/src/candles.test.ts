import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, type AssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeCandleProviderContract,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { BinanceCandles } from './binance-candles.ts';
import { DefiLlamaCandles } from './defillama-candles.ts';
import { CANDLE_ASSETS, CANDLE_REQUEST, STALE_CANDLE_REQUEST } from './test-assets.ts';

const fixtures = (file: string): RecordedExchange[] =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../fixtures/${file}.json`), 'utf8')) as RecordedExchange[];

const client = (service: string, fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock }), { fetch });
const binance = (fetch: FetchFn, clock: Clock = new ManualClock()): BinanceCandles =>
  new BinanceCandles({ http: client('binance', fetch, clock), clock });
const llama = (fetch: FetchFn, clock: Clock = new ManualClock()): DefiLlamaCandles =>
  new DefiLlamaCandles({ http: client('defillama', fetch, clock) });

function assetAt(index: number): AssetId {
  const asset = CANDLE_ASSETS[index]?.asset;
  if (asset === undefined) throw new Error('missing test asset');
  return asset;
}
const [ETH, ARB_WETH, STEEM, USDC] = [assetAt(0), assetAt(1), assetAt(2), assetAt(3)];

describeCandleProviderContract('Binance', {
  create: binance,
  fixtures: fixtures('binance-candles'),
  request: CANDLE_REQUEST,
  // USDC has no market of its own on Binance.
  unsupported: { asset: assetId(evmChainId(1), 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'), symbol: 'USDC' },
});

describeCandleProviderContract('DefiLlama', {
  create: llama,
  fixtures: fixtures('defillama-candles'),
  request: CANDLE_REQUEST,
  // A chain DefiLlama's keys do not cover.
  unsupported: { asset: 'cosmos:cosmoshub-4/slip44:118' as AssetId, symbol: 'ATOM' },
});

describe('BinanceCandles', () => {
  it('reads one market for every asset of the same coin, with real highs and lows', async () => {
    const answer = await binance(replayFetch(fixtures('binance-candles'))).getCandles(CANDLE_REQUEST);
    expect([...answer.keys()]).toEqual([ETH, ARB_WETH, STEEM]);
    expect(answer.get(ARB_WETH)).toBe(answer.get(ETH));
    const first = answer.get(ETH)?.[0];
    expect(first?.start.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(Number(first?.high)).toBeGreaterThan(Number(first?.low));
  });

  it('leaves a coin no longer traded to the next source', async () => {
    const answer = await binance(replayFetch(fixtures('binance-candles'))).getCandles(STALE_CANDLE_REQUEST);
    expect(answer.size).toBe(0);
  });
});

describe('DefiLlamaCandles', () => {
  it('keeps every request within 500 points, all tokens together: long reads go one token at a time', async () => {
    const urls: string[] = [];
    const fetch: FetchFn = (url) => {
      urls.push(url);
      return Promise.resolve(new Response(JSON.stringify({ coins: {} }), { status: 200 }));
    };
    const provider = llama(fetch);
    await provider.getCandles({ ...CANDLE_REQUEST, count: 500 });
    expect(urls).toHaveLength(4);
    urls.length = 0;
    await provider.getCandles({ ...CANDLE_REQUEST, count: 100 });
    // Five tokens of 100 points fit in one request: the four assets go together.
    expect(urls).toHaveLength(1);
  });

  it('turns hourly prices into candles for every token it knows, stablecoins included', async () => {
    const answer = await llama(replayFetch(fixtures('defillama-candles'))).getCandles(CANDLE_REQUEST);
    expect(answer.get(USDC)).toHaveLength(6);
    const candle = answer.get(USDC)?.[0];
    expect(candle?.open).toBe(candle?.close);
    expect(Math.abs(Number(candle?.close) - 1)).toBeLessThan(0.02);
    expect(answer.get(STEEM)?.[0]?.start.toISOString()).toBe('2026-12-02T00:00:00.000Z');
  });
});
