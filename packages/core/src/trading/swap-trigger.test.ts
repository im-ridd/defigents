import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import {
  buyAtPrice,
  priceOfReferences,
  priceOfSwap,
  swapReference,
  triggerReached,
  triggerRoomBps,
} from './swap-trigger.ts';

const d = decimal;
const ETH = { decimals: 18 };
const USDC = { decimals: 6 };

describe('triggerReached', () => {
  it('fires a limit sell from below and the others from above, the trigger included', () => {
    expect(triggerReached('limit-sell', d('4000'), d('4000'))).toBe(true);
    expect(triggerReached('limit-sell', d('4000'), d('3999.99'))).toBe(false);
    expect(triggerReached('stop-loss', d('3000'), d('2999'))).toBe(true);
    expect(triggerReached('stop-loss', d('3000'), d('3000.01'))).toBe(false);
    expect(triggerReached('limit-buy', d('3000'), d('3000'))).toBe(true);
    expect(triggerReached('limit-buy', d('3000'), d('3100'))).toBe(false);
  });
});

describe('prices', () => {
  it('reads a quote as the other token per priced token, whichever way the swap goes', () => {
    // 0.5 ETH sold for 1700 USDC: 3400 USDC per ETH.
    const halfEth = { units: 500_000_000_000_000_000n, ...ETH };
    const dollars = { units: 1_700_000_000n, ...USDC };
    expect(priceOfSwap('limit-sell', halfEth, dollars)).toBe('3400');
    // 1700 USDC spent for 0.5 ETH: still 3400 USDC per ETH.
    expect(priceOfSwap('limit-buy', dollars, halfEth)).toBe('3400');
    expect(priceOfSwap('stop-loss', halfEth, { units: 0n, ...USDC })).toBe('0');
    expect(priceOfSwap('limit-buy', dollars, { units: 0n, ...ETH })).toBeUndefined();
  });

  it('reads two reference prices the same way', () => {
    expect(priceOfReferences('stop-loss', d('3400'), d('1'))).toBe('3400');
    expect(priceOfReferences('limit-buy', d('1'), d('3400'))).toBe('3400');
    // ETH in BTC.
    expect(priceOfReferences('limit-sell', d('3400'), d('97000'))?.startsWith('0.035051')).toBe(true);
  });
});

describe('buyAtPrice', () => {
  it('gives what a sale brings at a price, the worst rounded up', () => {
    const sell = { units: 1_000_000_000_000_000_000n, ...ETH };
    expect(buyAtPrice('limit-sell', sell, 6, d('3400.5'), 'down')).toBe(3_400_500_000n);
    const third = { units: 1n, decimals: 0 };
    expect(buyAtPrice('stop-loss', third, 0, d('0.5'), 'up')).toBe(1n);
    expect(buyAtPrice('stop-loss', third, 0, d('0.5'), 'down')).toBe(0n);
  });

  it('gives what a purchase brings at a price', () => {
    // 1000 USDC at 3200 USDC per ETH: 0.3125 ETH.
    const spend = { units: 1_000_000_000n, ...USDC };
    expect(buyAtPrice('limit-buy', spend, 18, d('3200'), 'down')).toBe(312_500_000_000_000_000n);
    // At 3000: 0.333… ETH, the worst rounded up.
    expect(buyAtPrice('limit-buy', spend, 18, d('3000'), 'up')).toBe(333_333_333_333_333_334n);
  });
});

describe('triggerRoomBps', () => {
  it('measures the room between trigger and worst price, at least 1 bps', () => {
    expect(triggerRoomBps('limit-sell', d('4000'), d('3980'))).toEqual({ bps: 50 });
    expect(triggerRoomBps('stop-loss', d('3000'), d('3000'))).toEqual({ bps: 1 });
    expect(triggerRoomBps('limit-buy', d('3000'), d('3030'))).toEqual({ bps: 100 });
    expect(triggerRoomBps('stop-loss', d('3'), d('2.99999'))).toEqual({ bps: 1 });
  });

  it('refuses a worst price on the wrong side, too far, or not positive', () => {
    expect(triggerRoomBps('limit-sell', d('4000'), d('4001'))).toEqual({ problem: 'worst-on-wrong-side' });
    expect(triggerRoomBps('limit-buy', d('3000'), d('2999'))).toEqual({ problem: 'worst-on-wrong-side' });
    expect(triggerRoomBps('stop-loss', d('3000'), d('2699'))).toEqual({ problem: 'too-far' });
    expect(triggerRoomBps('stop-loss', d('3000'), d('2700'))).toEqual({ bps: 1000 });
    expect(triggerRoomBps('stop-loss', d('0'), d('0'))).toEqual({ problem: 'not-positive' });
  });
});

describe('swapReference', () => {
  it('follows curated tokens only, by their exact asset id', () => {
    expect(swapReference('eip155:8453/slip44:60')).toEqual({ kind: 'perp', coin: 'ETH' });
    expect(swapReference('eip155:8453/erc20:0xCBB7C0000AB88B473B1F5AFD9EF808440EED33BF')).toEqual({
      kind: 'perp',
      coin: 'BTC',
    });
    expect(swapReference('eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831')).toEqual({ kind: 'usd' });
    expect(
      swapReference('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'),
    ).toEqual({ kind: 'perp', coin: 'JUP' });
    // Not curated, whatever it calls itself.
    expect(swapReference('eip155:8453/erc20:0x0000000000000000000000000000000000000001')).toBeUndefined();
    // Solana mints are case-sensitive.
    expect(
      swapReference('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:jupyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'),
    ).toBeUndefined();
  });
});
