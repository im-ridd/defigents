import { decimal, DEPOSIT_SWAP_COINS, type AssetId, type Price } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { swapPrices } from './swap-prices.ts';

const { btc, eth } = DEPOSIT_SWAP_COINS;
const price = (assetId: AssetId, usd: string): Price => ({
  assetId,
  usd: decimal(usd),
  provenance: { source: 'test', fetchedAt: new Date(0) },
});
const ASKED = { assets: [btc.asset, eth.asset] };

describe('the market prices of a swap', () => {
  it('asks the other sources only for what the first does not have', async () => {
    const asked: AssetId[][] = [];
    const prices = swapPrices(
      { getPrices: () => Promise.resolve({ prices: [price(btc.asset, '50000')], assets: [] }) },
      {
        getPrices: (assets) => {
          asked.push([...assets]);
          return Promise.resolve({ prices: [price(eth.asset, '2500')] });
        },
      },
    );
    expect((await prices.getPrices(ASKED)).prices.map((p) => p.usd)).toEqual(['50000', '2500']);
    expect(asked).toEqual([[eth.asset]]);
  });

  it('keeps the prices it has when a source fails or is slow', async () => {
    const good = { getPrices: () => Promise.resolve({ prices: [price(btc.asset, '50000')], assets: [] }) };
    const down = { getPrices: () => Promise.reject(new Error('down')) };
    const asleep = { getPrices: () => new Promise<never>(() => undefined) };
    expect((await swapPrices(good, asleep, 20).getPrices(ASKED)).prices).toHaveLength(1);
    expect((await swapPrices(down, good, 20).getPrices(ASKED)).prices).toHaveLength(1);
    expect((await swapPrices(down, down, 20).getPrices(ASKED)).prices).toEqual([]);
  });
});
