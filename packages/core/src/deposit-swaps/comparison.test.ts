import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { DEPOSIT_SWAP_COINS } from './coins.ts';
import { compareSwapWays, feeToAskBps, keptFeeBps, type SwapQuoteHistory } from './comparison.ts';

const { btc, eth, usdtTron, usdcArbitrum, usdcEthereum, xmr } = DEPOSIT_SWAP_COINS;

/** 1,000 dollars of BTC at 50,000 each. */
const history = (provider: string, typical: string, change: Partial<SwapQuoteHistory> = {}): SwapQuoteHistory => ({
  provider,
  appFeeBps: 40,
  sellAmount: 2_000_000n,
  typical: decimal(typical),
  latest: decimal(typical),
  ...change,
});

describe('the ways behind a deposit address', () => {
  it('knows what each service leaves us of our fee', () => {
    expect(keptFeeBps('relay', 40)).toBe(40);
    expect(keptFeeBps('near-intents', 40)).toBe(20);
    expect(keptFeeBps('near-intents', 100)).toBe(50);
    expect(keptFeeBps('near-intents', 5)).toBe(3);
    expect(keptFeeBps('thorchain', 114)).toBe(100);
    for (const keep of [0, 5, 20, 40, 100, 200, 1000]) {
      for (const provider of ['near-intents', 'relay', 'thorchain']) {
        expect(keptFeeBps(provider, feeToAskBps(provider, keep))).toBe(keep);
      }
    }
  });

  it('shows the cost for the user next to what we keep, the cheapest first', () => {
    // BTC has 8 decimals and ETH 18: the shares come in base units.
    const ways = compareSwapWays(btc, eth, [
      history('near-intents', '9954000000'),
      history('fixedfloat', '9944000000', { appFeeBps: 0 }),
      history('chainflip', '9966000000', { latest: null }),
    ]);
    expect(ways).toEqual([
      { provider: 'chainflip', kind: 'service', typicalCost: '0.34', latestCost: null, kept: '0.4' },
      { provider: 'near-intents', kind: 'service', typicalCost: '0.46', latestCost: '0.46', kept: '0.2' },
      { provider: 'fixedfloat', kind: 'service-no-fee', typicalCost: '0.56', latestCost: '0.56', kept: '0' },
      // Our 0.40% and 150 satoshi of 2,000,000 are taken before the service is paid.
      { provider: 'fixedfloat', kind: 'our-wallet', typicalCost: '0.9652', latestCost: '0.9652', kept: '0.4' },
    ]);
  });

  it('counts the transfer from Tron, which weighs on small swaps', () => {
    const through = (dollars: bigint) =>
      compareSwapWays(usdtTron, usdcArbitrum, [
        history('fixedfloat', '1', { appFeeBps: 0, sellAmount: dollars * 1_000_000n }),
      ]).find((w) => w.kind === 'our-wallet')?.typicalCost;
    expect(through(1000n)).toBe('0.63');
    expect(through(115n)).toBe('2.4');
    expect(through(2n)).toBeUndefined();
  });

  it('leaves out our wallets where the cost of a transfer is not known', () => {
    const ways = compareSwapWays(xmr, btc, [history('exolix', '0.0001', { appFeeBps: 0 })]);
    expect(ways.map((w) => [w.kind, w.typicalCost])).toEqual([['service-no-fee', '0']]);
  });

  it('puts first what leaves us more when the user pays the same', () => {
    const same = '0.000000000000996';
    const ways = compareSwapWays(eth, usdcEthereum, [history('near-intents', same), history('direct', same)]);
    expect(ways.map((w) => [w.provider, w.kind, w.typicalCost, w.kept])).toEqual([
      ['direct', 'direct', '0.4', '0.4'],
      ['near-intents', 'service', '0.4', '0.2'],
    ]);
  });

  it('counts the routes we would sign as ours, and does not repeat the best of them', () => {
    const ways = compareSwapWays(eth, usdcEthereum, [
      history('direct', '0.000000000000996'),
      history('velora', '0.000000000000996'),
      history('across', '0.000000000000995'),
    ]);
    expect(ways.map((w) => [w.provider, w.kind, w.kept])).toEqual([
      ['velora', 'direct', '0.4'],
      ['across', 'direct', '0.4'],
    ]);
  });
});
