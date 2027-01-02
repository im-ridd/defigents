import {
  decimal,
  DEPOSIT_SWAP_COINS,
  depositSwapCoin,
  DepositSwapRefusedError,
  SwapOutages,
  type DepositSwapMinimum,
  type DepositSwapOpener,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type OpenedDepositSwap,
} from '@defigents/core';
import { agreeOwnSwapResult, openDepositSwapResult, quoteDepositSwapResult } from '@defigents/jobs';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { agreeOwnSwap, openDepositSwap, quoteDepositSwap, type DepositSwapServices } from './deposit-swap-quotes.ts';

const NOW = Date.UTC(2026, 11, 28, 12);
const { btc, eth } = DEPOSIT_SWAP_COINS;
const DATA = { sell: btc.asset, buy: eth.asset, amount: '2000000', keepBps: 100, off: [] };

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

const opener = (id: string, open: DepositSwapOpener['open'], served = true): DepositSwapOpener => ({
  id,
  supports: () => served,
  open,
});

const services = (quoters: DepositSwapQuoter[], change: Partial<DepositSwapServices> = {}): DepositSwapServices => ({
  quoters,
  openers: [],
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
  addressFor: (asset) => (asset === btc.asset ? 'public-btc' : 'public-eth'),
  coin: depositSwapCoin,
  clock: { now: () => NOW },
  patienceMs: 50,
  outages: new SwapOutages(() => NOW),
  ...change,
});

describe('the quotes of the Swap page', () => {
  it('puts the best for the user first and tells why the others are missing', async () => {
    const result = await quoteDepositSwap(
      services(
        [
          answer('small', 900n),
          answer('best', 1000n),
          answer('no-minimum', 5000n, { minBuy: null }),
          service('other', () => Promise.reject(new Error('never asked')), false),
          service('refuses', () => Promise.reject(new DepositSwapRefusedError('too-small', 'too low'))),
          service('down', () => Promise.reject(new Error('502'))),
          service('asleep', () => new Promise(() => undefined)),
        ],
        { openers: [opener('best', () => Promise.reject(new Error('not asked')))] },
      ),
      DATA,
    );
    expect(quoteDepositSwapResult.parse(result)).toEqual({
      quotes: [
        {
          provider: 'best',
          expectedBuy: '1000',
          minBuy: '990',
          seconds: 60,
          opens: true,
          accountCost: null,
          comesBack: null,
        },
        {
          provider: 'small',
          expectedBuy: '900',
          minBuy: '890',
          seconds: 60,
          opens: false,
          accountCost: null,
          comesBack: null,
        },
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

  it('passes on the least a service takes, when the service tells it', async () => {
    const tooSmall = (id: string, minimum: DepositSwapMinimum) =>
      service(id, () => Promise.reject(new DepositSwapRefusedError('too-small', 'too low', { minimum })));
    const quoters = [tooSmall('dollars', { usd: decimal('100') }), tooSmall('coins', { units: 8300n })];
    expect(quoteDepositSwapResult.parse(await quoteDepositSwap(services(quoters), DATA)).missing).toEqual([
      { provider: 'dollars', reason: 'too-small', minimum: { usd: '100' } },
      { provider: 'coins', reason: 'too-small', minimum: { units: '8300' } },
    ]);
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
        appFeeBps: 100,
      },
    ]);
    expect(result).toMatchObject({ quotes: [], sellPrice: null, buyPrice: null });
  });

  it('tells who receives to our own routes alone, and what paying them for the first time takes', async () => {
    const { usdcSolana, sol } = DEPOSIT_SWAP_COINS;
    const asked: [string, string | undefined, string][] = [];
    const curious = (id: string) =>
      service(id, async (request) => {
        asked.push([id, request.arrivesAt, request.recipient]);
        return answer(id, 1000n, { accountCost: id === 'jupiter' ? 46n : undefined }).quote(request);
      });
    const at = services([curious('jupiter'), curious('relay')]);
    const data = { ...DATA, sell: sol.asset, buy: usdcSolana.asset, recipient: 'the user' };
    const { quotes } = await quoteDepositSwap(at, data);
    expect(asked).toEqual([
      ['jupiter', 'the user', 'public-eth'],
      ['relay', undefined, 'public-eth'],
    ]);
    expect(quotes.map(({ provider, accountCost }) => [provider, accountCost])).toEqual([
      ['jupiter', '46'],
      ['relay', null],
    ]);
  });

  it('counts what comes back to the user when it puts the routes in order', async () => {
    const back = { comesBack: { amount: 7n, worth: 20n } };
    const { quotes } = await quoteDepositSwap(
      services([answer('all-at-once', 1010n), answer('ours', 1000n, back)]),
      DATA,
    );
    expect(quotes.map(({ provider, expectedBuy, comesBack }) => [provider, expectedBuy, comesBack])).toEqual([
      ['ours', '1000', { amount: '7', worth: '20' }],
      ['all-at-once', '1010', null],
    ]);
  });

  it('takes what the best service says the coins are worth, only where the market has no price', async () => {
    const worth = { sent: decimal('1000'), received: decimal('990') };
    const quoters = [answer('silent', 5n * 10n ** 17n), answer('tells', 4n * 10n ** 17n, { worth })];
    const none = { getPrices: () => Promise.resolve({ prices: [], assets: [] }) };
    // 0.02 BTC worth 1,000 dollars; 0.4 ETH worth 990.
    expect(await quoteDepositSwap(services(quoters, { prices: none }), DATA)).toMatchObject({
      sellPrice: '50000',
      buyPrice: '2475',
    });
    expect(await quoteDepositSwap(services(quoters), DATA)).toMatchObject({ sellPrice: '50000', buyPrice: '2500' });
  });

  it('asks each service for the fee that leaves us the same, and compares what arrives', async () => {
    const asked = new Map<string, number>();
    const noting = (id: string, expectedBuy: bigint) => {
      const quoter = answer(id, expectedBuy);
      return service(id, (request) => {
        asked.set(id, request.appFeeBps);
        return quoter.quote(request);
      });
    };
    const result = await quoteDepositSwap(services([noting('near-intents', 900n), noting('relay', 950n)]), DATA);
    // NEAR Intents keeps half of what it is asked.
    expect(Object.fromEntries(asked)).toEqual({ 'near-intents': 200, relay: 100 });
    expect(result.quotes.map((q) => q.provider)).toEqual(['relay', 'near-intents']);
  });
});

describe('a service on trial', () => {
  it('is asked without our fee, and still compared with the others', async () => {
    const both = services([answer('thorchain', 1001n), answer('relay', 1000n)]);
    expect((await quoteDepositSwap(both, DATA)).quotes.map((q) => q.provider)).toEqual(['thorchain', 'relay']);
  });
});

describe('the providers left out of the choice', () => {
  it('never asks one that is turned off, and tells it apart from one without these coins', async () => {
    const never = () => Promise.reject(new Error('never asked'));
    const at = services([service('relay', never), service('across', never, false), answer('best', 1000n)]);
    const result = await quoteDepositSwap(at, { ...DATA, off: ['relay', 'across'] });
    expect(result.missing).toEqual([
      { provider: 'relay', reason: 'off' },
      { provider: 'across', reason: 'unsupported' },
    ]);
    expect(result.quotes.map((q) => q.provider)).toEqual(['best']);
  });

  it('leaves out one that fails three times in a row, tells it once, and goes back to it later', async () => {
    let now = NOW;
    let down = true;
    let asked = 0;
    const told: string[] = [];
    const good = answer('relay', 1000n);
    const relay = service('relay', (request) => {
      asked += 1;
      return down ? Promise.reject(new Error('502')) : good.quote(request);
    });
    const refuses = service('mayan', () => Promise.reject(new DepositSwapRefusedError('no-route', 'none')));
    const at = services([relay, refuses], {
      outages: new SwapOutages(() => now),
      onPaused: (provider, kind) => told.push(`${provider} ${kind}`),
    });
    const reasons = async () => (await quoteDepositSwap(at, DATA)).missing.map((m) => m.reason);
    for (let i = 0; i < 3; i++) expect(await reasons()).toEqual(['unavailable', 'no-route']);
    expect(await reasons()).toEqual(['paused', 'no-route']);
    expect(asked).toBe(3);
    expect(told).toEqual(['relay quote']);
    now += 5 * 60_000;
    down = false;
    expect(await reasons()).toEqual(['no-route']);
    expect(asked).toBe(4);
  });
});

describe('a provider we ask too often', () => {
  it('has no quote for a while, and is never taken for one that fails', async () => {
    const told: string[] = [];
    const busy = (kind: 'rate-limited' | 'circuit-open') =>
      service('relay', () => Promise.reject(new ProviderError('relay', kind, 'HTTP 429')));
    for (const kind of ['rate-limited', 'circuit-open'] as const) {
      const at = services([busy(kind)], { onPaused: (provider) => told.push(provider) });
      for (let i = 0; i < 5; i++) {
        expect((await quoteDepositSwap(at, DATA)).missing).toEqual([{ provider: 'relay', reason: 'unavailable' }]);
      }
    }
    expect(told).toEqual([]);
  });
});

describe('opening a swap', () => {
  const OPEN = {
    provider: 'relay',
    sell: btc.asset,
    buy: eth.asset,
    amount: '2000000',
    expectedBuy: '1000',
    recipient: 'user-eth',
    refundTo: 'user-btc',
    keepBps: 0,
    feeTo: null,
  };
  const opened = ({ sell, buy, amount, appFeeBps }: DepositSwapRequest): OpenedDepositSwap => ({
    provider: 'relay',
    sell,
    buy,
    sellAmount: amount,
    expectedBuy: 1000n,
    minBuy: 990n,
    appFeeBps,
    seconds: 5,
    expiresAt: new Date(NOW + 60_000),
    depositAddress: 'deposit-here',
    reference: 'ref-1',
    proof: '{}',
    depositBefore: new Date(NOW + 3_600_000),
  });
  const at = (...openers: DepositSwapOpener[]) => services([], { openers });

  it('uses the addresses of the user', async () => {
    const asked: DepositSwapRequest[] = [];
    const relay = opener('relay', (request) => {
      asked.push(request);
      return Promise.resolve(opened(request));
    });
    const result = openDepositSwapResult.parse(await openDepositSwap(at(relay), OPEN));
    expect(result).toEqual({
      status: 'opened',
      depositAddress: 'deposit-here',
      reference: 'ref-1',
      proof: '{}',
      sellAmount: '2000000',
      expectedBuy: '1000',
      minBuy: '990',
      seconds: 5,
      depositBefore: '2026-12-28T13:00:00.000Z',
    });
    expect(asked).toMatchObject([{ recipient: 'user-eth', refundTo: 'user-btc', amount: 2_000_000n, appFeeBps: 0 }]);
  });

  it('asks each service for the fee that leaves us what was chosen, and tells it where to send it', async () => {
    const asked: DepositSwapRequest[] = [];
    const taking = (id: string) =>
      opener(id, (request) => {
        asked.push(request);
        return Promise.resolve({ ...opened(request), provider: id });
      });
    const both = at(taking('relay'), taking('near-intents'));
    for (const provider of ['relay', 'near-intents']) {
      const result = await openDepositSwap(both, { ...OPEN, provider, keepBps: 100, feeTo: 'our-wallet' });
      expect(result).toMatchObject({ status: 'opened' });
    }
    // NEAR Intents keeps half of it.
    expect(asked.map(({ appFeeBps, feeTo }) => [appFeeBps, feeTo])).toEqual([
      [100, 'our-wallet'],
      [200, 'our-wallet'],
    ]);
  });

  it('says no for a service that cannot, a refusal or no minimum, and throws on an outage', async () => {
    const refuses = opener('relay', () => Promise.reject(new DepositSwapRefusedError('blocked', 'no')));
    const vague = opener('relay', (request) => Promise.resolve({ ...opened(request), minBuy: null }));
    const asleep = opener('relay', () => new Promise(() => undefined));
    expect(await openDepositSwap(at(), OPEN)).toEqual({ status: 'refused', reason: 'unsupported' });
    expect(await openDepositSwap(at(refuses), OPEN)).toEqual({ status: 'refused', reason: 'blocked' });
    expect(await openDepositSwap(at(vague), OPEN)).toEqual({ status: 'refused', reason: 'rejected' });
    await expect(openDepositSwap(at(asleep), OPEN)).rejects.toThrow('no answer');
  });

  it('refuses an offer clearly below its price, and leaves out one that always does so', async () => {
    const offering = (expectedBuy: bigint) =>
      services([answer('relay', 1000n), answer('across', 900n)], {
        openers: [opener('relay', (request) => Promise.resolve({ ...opened(request), expectedBuy }))],
      });
    expect(await openDepositSwap(offering(995n), OPEN)).toMatchObject({ status: 'opened', expectedBuy: '995' });
    const less = offering(994n);
    const refused = { status: 'refused', reason: 'price-moved' };
    for (let i = 0; i < 3; i++) {
      expect(openDepositSwapResult.parse(await openDepositSwap(less, OPEN))).toEqual(refused);
    }
    // The user is now offered the next best.
    expect((await quoteDepositSwap(less, DATA)).quotes.map((q) => q.provider)).toEqual(['across']);
  });

  it('takes a little less than asked at the same price, and never more', async () => {
    const sending = (sellAmount: bigint, expectedBuy: bigint) =>
      at(opener('relay', (request) => Promise.resolve({ ...opened(request), sellAmount, expectedBuy })));
    const less = await openDepositSwap(sending(1_960_000n, 980n), OPEN);
    expect(openDepositSwapResult.parse(less)).toMatchObject({ sellAmount: '1960000', expectedBuy: '980' });
    expect(await openDepositSwap(sending(1_960_000n, 970n), OPEN)).toMatchObject({ reason: 'price-moved' });
    await expect(openDepositSwap(sending(2_000_001n, 1001n), OPEN)).rejects.toThrow('more than the user agreed');
  });

  it('leaves out of the quotes one that never opens', async () => {
    const told: string[] = [];
    const broken = services([answer('relay', 1000n)], {
      openers: [opener('relay', () => Promise.reject(new Error('401')))],
      onPaused: (provider, kind) => told.push(`${provider} ${kind}`),
    });
    for (let i = 0; i < 3; i++) await expect(openDepositSwap(broken, OPEN)).rejects.toThrow('401');
    expect(told).toEqual(['relay open']);
    expect((await quoteDepositSwap(broken, DATA)).missing).toEqual([{ provider: 'relay', reason: 'paused' }]);
  });
});

describe('agreeing on a swap through an address of ours', () => {
  const { ethArbitrum, usdcArbitrum, usdcEthereum, usdcSolana, sol } = DEPOSIT_SWAP_COINS;
  const CONFIRMED = {
    provider: 'kyberswap',
    sell: usdcArbitrum.asset,
    buy: ethArbitrum.asset,
    amount: '100000000',
    expectedBuy: '1000',
    recipient: 'user-eth',
    refundTo: 'user-usdc',
    keepBps: 0,
    feeTo: null,
  };
  const NOTHING_KEPT = { gasKept: '0', feeKept: '0', feeApart: false };

  it('gives the terms, and writes down the prices the signer needs', async () => {
    const kept: string[] = [];
    const at = services([answer('kyberswap', 1000n)], {
      keepPrices: (prices) => {
        kept.push(...prices.map((p) => p.assetId));
        return Promise.resolve();
      },
    });
    const agreed = agreeOwnSwapResult.parse(await agreeOwnSwap(at, CONFIRMED));
    expect(agreed).toEqual({ status: 'agreed', expectedBuy: '1000', minBuy: '990', seconds: 60, ...NOTHING_KEPT });
    expect(kept).toEqual([usdcArbitrum.asset, ethArbitrum.asset]);
    kept.length = 0;
    const jupiter = { ...at, quoters: [answer('jupiter', 1000n)] };
    const token = `${usdcSolana.asset.split('/')[0] ?? ''}/token:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`;
    await agreeOwnSwap(jupiter, { ...CONFIRMED, provider: 'jupiter', sell: usdcSolana.asset, buy: token });
    expect(kept).toEqual([usdcSolana.asset, token, sol.asset]);
  });

  it('says what would stay with us, in the coin sent', async () => {
    const quoter = answer('kyberswap', 1000n);
    const keeping = {
      ...quoter,
      quote: async (request: DepositSwapRequest) => ({
        ...(await quoter.quote(request)),
        keeps: { gas: 40_000n, fee: 1n, feeApart: true },
      }),
    };
    expect(await agreeOwnSwap(services([keeping]), CONFIRMED)).toMatchObject({
      gasKept: '40000',
      feeKept: '1',
      feeApart: true,
    });
  });

  it('is offered only on one network where the signer has addresses, and never through a service', async () => {
    const at = services([answer('kyberswap', 1000n), answer('across', 1000n), answer('relay', 1000n)]);
    const base = (asset: string): string => asset.replace('eip155:42161', 'eip155:8453');
    const none = { status: 'refused', reason: 'unsupported' };
    for (const other of [
      { provider: 'across', buy: usdcEthereum.asset },
      { provider: 'relay' },
      { provider: 'velora' },
      { sell: base(usdcArbitrum.asset), buy: base(ethArbitrum.asset) },
    ]) {
      expect(await agreeOwnSwap(at, { ...CONFIRMED, ...other })).toEqual(none);
    }
    const one = services([answer('kyberswap', 1000n), answer('relay', 900n)]);
    const quoted = await quoteDepositSwap(one, { ...CONFIRMED, keepBps: 0, off: [] });
    expect(quoted.quotes.map(({ provider, opens }) => [provider, opens])).toEqual([
      ['kyberswap', true],
      ['relay', false],
    ]);
  });

  it('says no when the price moved, and writes nothing down', async () => {
    const keepPrices = () => Promise.reject(new Error('nothing to keep'));
    const at = services([answer('kyberswap', 990n)], { keepPrices });
    expect(await agreeOwnSwap(at, CONFIRMED)).toEqual({ status: 'refused', reason: 'price-moved' });
  });
});
