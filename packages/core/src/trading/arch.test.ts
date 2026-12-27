import { describe, expect, it } from 'vitest';
import { ARCH_ROUTES, archRoute, archWithdrawalNonce } from './arch.ts';

describe('the routes of Arch', () => {
  it('are one per network, each with its USDC', () => {
    expect(new Set(ARCH_ROUTES.map((r) => r.routeId)).size).toBe(ARCH_ROUTES.length);
    for (const route of ARCH_ROUTES) {
      expect(archRoute(route.chain)).toBe(route);
      expect(route.asset.startsWith(`${route.chain}/`)).toBe(true);
    }
    expect(archRoute('eip155:10')).toBeUndefined();
  });
});

describe('the number of a withdrawal', () => {
  const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

  it('is always the same for the same operation, and fits the bridge', () => {
    expect(archWithdrawalNonce(ID)).toBe(0x3a0c0305e82c3301n);
    expect(archWithdrawalNonce(ID.toUpperCase())).toBe(archWithdrawalNonce(ID));
    expect(archWithdrawalNonce('ffffffff-ffff-4fff-bfff-ffffffffffff')).toBe(2n ** 64n - 1n);
  });

  it('differs between operations, and needs one', () => {
    expect(archWithdrawalNonce('3f2504e0-4f89-41d3-9a0c-0305e82c3302')).not.toBe(archWithdrawalNonce(ID));
    expect(() => archWithdrawalNonce('7')).toThrow(RangeError);
  });
});
