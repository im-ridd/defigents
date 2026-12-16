import { describe, expect, it } from 'vitest';
import { approvalCall } from './calls.ts';

const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';

describe('approvalCall', () => {
  it('encodes an exact ERC-20 approval for the router', () => {
    const call = approvalCall({ token: USDC, spender: ROUTER, amount: 1_000_000n });
    expect(call).toEqual({
      family: 'eip155',
      to: USDC,
      value: 0n,
      data: `0x095ea7b3${'0'.repeat(24)}${ROUTER.slice(2)}${'0'.repeat(59)}f4240`,
    });
  });

  it('refuses addresses that are not lowercase hex and amounts out of range', () => {
    expect(() => approvalCall({ token: USDC.toUpperCase(), spender: ROUTER, amount: 1n })).toThrow(RangeError);
    expect(() => approvalCall({ token: USDC, spender: ROUTER, amount: -1n })).toThrow(RangeError);
    expect(() => approvalCall({ token: USDC, spender: ROUTER, amount: 1n << 256n })).toThrow(RangeError);
  });
});
