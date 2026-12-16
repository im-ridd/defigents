import { describe, expect, it } from 'vitest';
import { TENANT_A, WALLET_1, WALLET_2 } from '../../test/fixtures.ts';
import { parseUnits } from '../venues/decimal.ts';
import type { PlatformCaps, SignedSoFar } from '../venues/policy.ts';
import {
  approvalVerdict,
  PRICE_MAX_AGE_MS,
  swapValue,
  swapVerdict,
  type PriceRecord,
  type SwapFacts,
  type SwapMandateRecord,
} from './policy.ts';

const now = new Date(Date.UTC(2026, 11, 16, 12));
const ARBITRUM = 'eip155:42161';
const ETH = `${ARBITRUM}/slip44:60`;
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
const JUNK = `${ARBITRUM}/erc20:0x1111111111111111111111111111111111111111`;
const usd = (text: string): bigint => parseUnits(text) ?? 0n;
const scope = { tenantId: TENANT_A, walletId: WALLET_1 };
const caps: PlatformCaps = { maxOrderNotional: usd('500'), maxDailyNotional: usd('2000'), maxOpeningPerMinute: 20 };
const none: SignedSoFar = { mandate: 0n, mandateSold: 0n, walletDay: 0n, walletMinute: 0 };

const price = (value: string, over: Partial<PriceRecord> = {}): PriceRecord => ({
  usd: value,
  at: new Date(now.getTime() - 60_000),
  decimals: 6,
  spam: false,
  ...over,
});

// 100 USDC for at least 0.03 ETH: 3,333.33 USDC per ETH at worst.
const facts: SwapFacts = {
  chain: ARBITRUM,
  sellAsset: USDC,
  buyAsset: ETH,
  amountIn: 100_000_000n,
  minOut: 3n * 10n ** 16n,
};

function mandate(over: Partial<SwapMandateRecord> = {}): SwapMandateRecord {
  return {
    id: 'm1',
    tenantId: TENANT_A,
    walletId: WALLET_1,
    kind: 'swap',
    chain: ARBITRUM,
    network: 'mainnet',
    sellAsset: USDC,
    buyAsset: ETH,
    maxSell: 200_000_000n,
    minBuy: 6n * 10n ** 16n,
    exit: false,
    expiresAt: new Date(now.getTime() + 600_000),
    revokedAt: null,
    ...over,
  };
}

const context = (over: Partial<Parameters<typeof swapVerdict>[1]> = {}): Parameters<typeof swapVerdict>[1] => ({
  scope,
  mandate: mandate(),
  sold: 0n,
  paused: false,
  now,
  signed: none,
  caps,
  value: usd('100'),
  ...over,
});

describe('swap value', () => {
  it('takes the larger side, rounded up, from fresh prices with decimals', () => {
    const prices = new Map([
      [USDC, price('1.0001')],
      [ETH, price('3000', { decimals: null })],
    ]);
    // 100 USDC × 1.0001 = 100.01; 0.03 ETH × 3000 (coin decimals: 18) = 90.
    expect(swapValue(facts, prices, now)).toBe(usd('100.01'));
    expect(swapValue({ ...facts, minOut: 4n * 10n ** 16n }, prices, now)).toBe(usd('120'));
    expect(swapValue({ ...facts, amountIn: 1n }, new Map([[USDC, price('0.000000000000000000001')]]), now)).toBe(1n);
  });

  it('leaves out stale, spam, zero and unreadable prices, and tokens without decimals', () => {
    const stale = new Date(now.getTime() - PRICE_MAX_AGE_MS - 1);
    for (const record of [
      price('1', { at: stale }),
      price('1', { spam: true }),
      price('0'),
      price('1e-3'),
      price('1', { decimals: null }),
    ]) {
      expect(swapValue({ ...facts, buyAsset: JUNK }, new Map([[USDC, record]]), now)).toBeUndefined();
    }
  });
});

describe('swap verdicts', () => {
  it('allows a swap inside its mandate and the caps', () => {
    expect(swapVerdict(facts, context())).toEqual({ kind: 'allowed', opening: 1, notional: usd('100') });
  });

  it('holds the least output to the mandate in proportion, and the total sold', () => {
    expect(swapVerdict({ ...facts, minOut: 3n * 10n ** 16n - 1n }, context())).toEqual({
      kind: 'mandate',
      reasons: ['worse-price'],
    });
    expect(swapVerdict(facts, context({ sold: 100_000_001n }))).toEqual({
      kind: 'mandate',
      reasons: ['total-exceeded'],
    });
    expect(swapVerdict({ ...facts, buyAsset: JUNK }, context())).toEqual({ kind: 'mandate', reasons: ['market'] });
  });

  it('refuses a mandate of another wallet or chain, revoked or expired, or none', () => {
    const verdict = swapVerdict(
      facts,
      context({ mandate: mandate({ walletId: WALLET_2, chain: 'eip155:1', revokedAt: now, expiresAt: now }) }),
    );
    expect(verdict).toEqual({ kind: 'mandate', reasons: ['other-wallet', 'wrong-venue', 'revoked', 'expired'] });
    expect(swapVerdict(facts, context({ mandate: undefined }))).toEqual({ kind: 'mandate', reasons: ['no-mandate'] });
  });

  it('lets only exits through while paused', () => {
    expect(swapVerdict(facts, context({ paused: true }))).toEqual({ kind: 'paused' });
    expect(swapVerdict(facts, context({ paused: true, mandate: mandate({ exit: true }) })).kind).toBe('allowed');
  });

  it('keeps every swap under the caps of the platform, and refuses one nobody can value', () => {
    expect(swapVerdict(facts, context({ value: usd('500.01') }))).toEqual({ kind: 'limit', reasons: ['order-cap'] });
    const busy = { ...none, walletDay: usd('1950'), walletMinute: 20 };
    expect(swapVerdict(facts, context({ signed: busy }))).toEqual({ kind: 'limit', reasons: ['daily-cap', 'rate'] });
    expect(swapVerdict(facts, context({ value: undefined }))).toEqual({ kind: 'limit', reasons: ['unpriced'] });
  });
});

describe('approval verdicts', () => {
  const approval = { chain: ARBITRUM, asset: USDC, amount: 100_000_000n };
  const base = { scope, mandate: mandate(), sold: 0n, paused: false, now };

  it('always lets an allowance be taken back', () => {
    expect(approvalVerdict({ ...approval, amount: 0n }, { ...base, mandate: undefined, paused: true }).kind).toBe(
      'allowed',
    );
  });

  it('allows the mandate’s sell token up to what it may still sell, never while paused', () => {
    expect(approvalVerdict(approval, base).kind).toBe('allowed');
    expect(approvalVerdict(approval, { ...base, sold: 150_000_000n })).toEqual({
      kind: 'mandate',
      reasons: ['total-exceeded'],
    });
    expect(approvalVerdict({ ...approval, asset: JUNK }, base)).toEqual({ kind: 'mandate', reasons: ['market'] });
    expect(approvalVerdict(approval, { ...base, paused: true })).toEqual({ kind: 'paused' });
    expect(approvalVerdict(approval, { ...base, mandate: undefined })).toEqual({
      kind: 'mandate',
      reasons: ['no-mandate'],
    });
  });
});
