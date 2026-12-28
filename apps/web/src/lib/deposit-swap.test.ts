import type { DepositSwapCoinView, DepositSwapRouteView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  arrivalTime,
  bestRoute,
  firstDraft,
  flipped,
  marketGap,
  marketGapUsd,
  noRouteText,
  notReady,
  shareUsd,
  shortTime,
  withCoin,
} from './deposit-swap.ts';

const coin = (asset: string): DepositSwapCoinView => ({
  asset,
  chain: 'eip155:1',
  network: 'Ethereum',
  symbol: asset,
  decimals: 18,
  logoUrl: null,
});
const DRAFT = { sell: 'btc', buy: 'eth', typed: '0.5', recipient: 'my-eth', refundTo: 'my-btc' };

describe('the pair of a swap', () => {
  it('starts on the first two coins', () => {
    expect(firstDraft([coin('btc'), coin('eth'), coin('sol')])).toMatchObject({ sell: 'btc', buy: 'eth', typed: '' });
  });

  it('turns round with its addresses, and without the amount of the other coin', () => {
    const other = { sell: 'eth', buy: 'btc', typed: '', recipient: 'my-btc', refundTo: 'my-eth' };
    expect(flipped(DRAFT)).toEqual(other);
    expect(withCoin(DRAFT, 'sell', 'eth')).toEqual(other);
    expect(withCoin(DRAFT, 'buy', 'btc')).toEqual(other);
  });

  it('keeps the amount only while the coin sent stays', () => {
    expect(withCoin(DRAFT, 'buy', 'sol')).toEqual({ ...DRAFT, buy: 'sol' });
    expect(withCoin(DRAFT, 'sell', 'sol')).toEqual({ ...DRAFT, sell: 'sol', typed: '' });
    expect(withCoin(DRAFT, 'sell', 'btc')).toBe(DRAFT);
  });
});

describe('how a quote reads', () => {
  it('tells the time in seconds, then in minutes', () => {
    expect([arrivalTime(27.4), arrivalTime(719), arrivalTime(null)]).toEqual([
      'About 27 seconds',
      'About 12 minutes',
      'Not estimated',
    ]);
    expect([shortTime(0.4), shortTime(89), shortTime(1014)]).toEqual(['1 s', '89 s', '17 min']);
  });

  it('compares with the market in both directions', () => {
    const dollars = (usd: string): string => `$${usd}`;
    expect([marketGap('0.4231'), marketGap('-0.085'), marketGap('0.001')]).toEqual(['−0.42%', '+0.09%', '0%']);
    expect(marketGapUsd('0.5', '1000', dollars)).toBe('−$5');
    expect(marketGapUsd('-0.5', '1000', dollars)).toBe('+$5');
    expect(marketGapUsd('0.001', '1000', dollars)).toBe('$0');
    expect(marketGapUsd('0.5', null, dollars)).toBeNull();
    expect(shareUsd('0.5', '1000')).toBe('5');
    expect(shareUsd('0.5', null)).toBeNull();
  });

  it('says first what the user can change', () => {
    expect(
      noRouteText([
        { provider: 'relay', reason: 'unavailable' },
        { provider: 'chainflip', reason: 'too-small' },
      ]),
    ).toContain('too small');
    expect(noRouteText([{ provider: 'relay', reason: 'unavailable' }])).toContain('did not answer');
    expect(noRouteText([{ provider: 'relay', reason: 'unsupported' }])).toContain('Nobody swaps');
  });
});

describe('the route offered', () => {
  const route = (provider: string, opens: boolean): DepositSwapRouteView => ({
    provider,
    expectedBuy: '100',
    minBuy: '99',
    seconds: 5,
    cost: null,
    kept: '0',
    opens,
  });

  it('is the best one that can be opened, or the best price when none can', () => {
    const [dear, cheap] = [route('relay', true), route('chainflip', false)];
    expect(bestRoute([cheap, dear])).toBe(dear);
    expect(bestRoute([cheap])).toBe(cheap);
    expect(bestRoute([])).toBeUndefined();
  });

  it('can be confirmed only with both addresses checked and no fee of ours', () => {
    const ready = { route: route('relay', true), withFee: false, recipient: true, refundTo: true };
    expect(notReady(ready)).toBeNull();
    expect(notReady({ ...ready, route: undefined })).toBe('Type how much to send');
    expect(notReady({ ...ready, route: route('chainflip', false) })).toMatch(/No service/);
    expect(notReady({ ...ready, recipient: undefined })).toBe('Add where to receive');
    expect(notReady({ ...ready, refundTo: false })).toBe('Add a refund address');
    expect(notReady({ ...ready, withFee: true })).toMatch(/fee/);
  });
});
