import { describe, expect, it } from 'vitest';
import { assetId, chainId } from '../ids/caip.ts';
import { mandateMinimum, rankSwapQuotes, tightenedSlippage, type SwapQuote, type SwapRequest } from './swap.ts';

const now = new Date(Date.UTC(2026, 11, 15, 12));
const base = chainId('eip155', '8453');
const eth = assetId(base, 'slip44', '60');
const usdc = assetId(base, 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');

const request: SwapRequest = {
  chain: base,
  sell: eth,
  buy: usdc,
  amount: 10n ** 18n,
  wallet: '0x0000000000000000000000000000000000000001',
  slippageBps: 50,
};

function quote(provider: string, expectedBuy: bigint, overrides: Partial<SwapQuote> = {}): SwapQuote {
  return {
    provider,
    chain: base,
    sell: eth,
    buy: usdc,
    sellAmount: request.amount,
    expectedBuy,
    minBuy: (expectedBuy * 995n) / 1000n,
    networkFeeInBuy: null,
    router: '0xrouter',
    expiresAt: new Date(now.getTime() + 30_000),
    raw: {},
    ...overrides,
  };
}

describe('swap quote ranking', () => {
  it('ranks on what is left after network cost, best first, the rest as fallbacks', () => {
    const quotes = [
      quote('kyberswap', 3_000_000_000n, { networkFeeInBuy: 20_000_000n }),
      quote('velora', 2_990_000_000n, { networkFeeInBuy: 1_000_000n }),
    ];
    expect(rankSwapQuotes(quotes, request, 0n, now).ranked.map((q) => q.provider)).toEqual(['velora', 'kyberswap']);
  });

  it('breaks ties on the guaranteed output, then on the name', () => {
    const quotes = [
      quote('b', 3_000_000_000n),
      quote('a', 3_000_000_000n),
      quote('c', 3_000_000_000n, { minBuy: 2_999_000_000n }),
    ];
    expect(rankSwapQuotes(quotes, request, 0n, now).ranked.map((q) => q.provider)).toEqual(['c', 'a', 'b']);
  });

  it('leaves out quotes that are expired, for something else or below the worst price', () => {
    const { ranked, rejected } = rankSwapQuotes(
      [
        quote('expired', 3_000_000_000n, { expiresAt: now }),
        quote('other', 3_000_000_000n, { sellAmount: 1n }),
        quote('pair', 3_000_000_000n, { buy: eth }),
        quote('loose', 3_000_000_000n, { minBuy: 3_100_000_000n }),
        quote('low', 2_000_000_000n),
        quote('good', 3_000_000_000n),
      ],
      request,
      2_900_000_000n,
      now,
    );
    expect(ranked.map((q) => q.provider)).toEqual(['good']);
    expect(rejected.map((r) => r.provider)).toEqual(['expired', 'other', 'pair', 'loose', 'low']);
  });
});

describe('mandate minimum and tightened slippage', () => {
  it('scales the least output to the amount, rounding up as the signer does', () => {
    expect(mandateMinimum(300n, 1000n, 1000n)).toBe(300n);
    expect(mandateMinimum(300n, 1000n, 333n)).toBe(100n);
    expect(mandateMinimum(1n, 3n, 1n)).toBe(1n);
    expect(() => mandateMinimum(1n, 0n, 1n)).toThrow(RangeError);
  });

  it('keeps the route above the minimum, never past the slippage allowed', () => {
    expect(tightenedSlippage(10_000n, 9_950n, 50)).toBe(50);
    expect(tightenedSlippage(10_000n, 9_980n, 50)).toBe(20);
    expect(tightenedSlippage(10_000n, 9_999n, 50)).toBe(1);
    expect(tightenedSlippage(100_000n, 99_999n, 50)).toBeUndefined();
    expect(tightenedSlippage(9_950n, 9_950n, 50)).toBeUndefined();
  });
});
