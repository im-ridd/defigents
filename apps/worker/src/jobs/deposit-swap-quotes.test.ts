import {
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from '@defigents/core';
import { quoteDepositSwapResult } from '@defigents/jobs';
import { describe, expect, it } from 'vitest';
import { quoteDepositSwap, type DepositSwapServices } from './deposit-swap-quotes.ts';

const NOW = Date.UTC(2026, 11, 28, 12);
const { btc, eth } = DEPOSIT_SWAP_COINS;
const DATA = { sell: btc.asset, buy: eth.asset, amount: '2000000', appFeeBps: 40 };

const answer = (provider: string, expectedBuy: bigint, change: Partial<DepositSwapQuote> = {}) =>
  service(provider, ({ sell, buy, amount, appFeeBps }) =>
    Promise.resolve({
      provider,
      sell,
      buy,
      sellAmount: amount,
      expectedBuy,
      minBuy: expectedBuy - 10n,
      appFeeBps,
      seconds: 60,
      expiresAt: new Date(NOW + 60_000),
      ...change,
    }),
  );

function service(
  id: string,
  quote: (request: DepositSwapRequest) => Promise<DepositSwapQuote>,
  served = true,
): DepositSwapQuoter {
  return { id, takesAppFee: true, supports: () => served, quote };
}

const services = (quoters: DepositSwapQuoter[], change: Partial<DepositSwapServices> = {}): DepositSwapServices => ({
  quoters,
  prices: {
    getPrices: ({ assets }) =>
      Promise.resolve({
        prices: assets.map((assetId) => ({
          assetId,
          usd: decimal(assetId === btc.asset ? '50000' : '2500'),
          provenance: { source: 'test', fetchedAt: new Date(NOW) },
        })),
        assets: [],
      }),
  },
  addresses: new Map([
    [btc.asset, 'public-btc'],
    [eth.asset, 'public-eth'],
  ]),
  clock: { now: () => NOW },
  patienceMs: 50,
  ...change,
});

describe('the quotes of the Swap page', () => {
  it('puts the best for the user first and tells why the others are missing', async () => {
    const result = await quoteDepositSwap(
      services([
        answer('small', 900n),
        answer('best', 1000n),
        answer('no-minimum', 5000n, { minBuy: null }),
        service('other', () => Promise.reject(new Error('never asked')), false),
        service('refuses', () => Promise.reject(new DepositSwapRefusedError('too-small', 'too low'))),
        service('down', () => Promise.reject(new Error('502'))),
        service('asleep', () => new Promise(() => undefined)),
      ]),
      DATA,
    );
    expect(quoteDepositSwapResult.parse(result)).toEqual({
      quotes: [
        { provider: 'best', expectedBuy: '1000', minBuy: '990', seconds: 60 },
        { provider: 'small', expectedBuy: '900', minBuy: '890', seconds: 60 },
      ],
      missing: [
        { provider: 'other', reason: 'unsupported' },
        { provider: 'refuses', reason: 'too-small' },
        { provider: 'down', reason: 'unavailable' },
        { provider: 'asleep', reason: 'unavailable' },
        { provider: 'no-minimum', reason: 'rejected' },
      ],
      sellPrice: '50000',
      buyPrice: '2500',
    });
  });

  it('asks with public addresses, and quotes without the market prices too', async () => {
    const asked: DepositSwapRequest[] = [];
    const curious = service('curious', (request) => {
      asked.push(request);
      return Promise.reject(new DepositSwapRefusedError('no-route', 'none'));
    });
    const prices = { getPrices: () => Promise.reject(new Error('down')) };
    const result = await quoteDepositSwap(services([curious], { prices }), DATA);
    expect(asked).toEqual([
      {
        sell: btc.asset,
        buy: eth.asset,
        amount: 2_000_000n,
        recipient: 'public-eth',
        refundTo: 'public-btc',
        appFeeBps: 40,
      },
    ]);
    expect(result).toMatchObject({ quotes: [], sellPrice: null, buyPrice: null });
  });
});
