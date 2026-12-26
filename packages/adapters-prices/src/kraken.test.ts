import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS, evmChainId, nativeAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describePriceProviderContract,
  ManualClock,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { isKrakenRateLimit, KrakenPrices } from './kraken.ts';

const { btc, xmr } = DEPOSIT_SWAP_COINS;
const ALL = Object.values(DEPOSIT_SWAP_COINS).map((c) => c.asset);

const kraken = (fetch: FetchFn, clock: Clock = new ManualClock()): KrakenPrices =>
  new KrakenPrices({
    http: new HttpClient(new ProviderGate('kraken', DEFAULT_GATE_POLICY, { clock }), {
      fetch,
      detectRateLimit: isKrakenRateLimit,
    }),
    clock,
  });

describePriceProviderContract('KrakenPrices', {
  create: kraken,
  unsupportedChain: evmChainId(424_242),
  rateLimitBody: { error: ['EGeneral:Too many requests'] },
  cases: [
    {
      name: 'the coins of the swaps with a deposit address',
      assets: ALL,
      fixtures: JSON.parse(
        readFileSync(resolve(import.meta.dirname, '../fixtures/kraken.json'), 'utf8'),
      ) as RecordedExchange[],
      expectPriced: ALL,
    },
  ],
});

describe('KrakenPrices', () => {
  it('gives the middle of the best offers, and no price for an empty book', async () => {
    const result = {
      XXBTZUSD: { a: ['50000.2', '1'], b: ['50000.1', '1'] },
      XXMRZUSD: { a: ['400', '1'], b: ['0', '0'] },
    };
    const { prices } = await kraken(constantFetch(200, { error: [], result })).getPrices({
      assets: [btc.asset, xmr.asset],
    });
    expect(prices.map((p) => [p.assetId, p.usd])).toEqual([[btc.asset, '50000.15']]);
  });

  it('asks nothing for coins it does not know, and says when Kraken refuses', async () => {
    const refusing = kraken(constantFetch(200, { error: ['EQuery:Unknown asset pair'] }));
    const unknown = nativeAssetId(evmChainId(42161), 60);
    expect(await refusing.getPrices({ assets: [unknown] })).toEqual({ prices: [], assets: [] });
    await expect(refusing.getPrices({ assets: [btc.asset] })).rejects.toMatchObject({ kind: 'rejected' });
  });
});
