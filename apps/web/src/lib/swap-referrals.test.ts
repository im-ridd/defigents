import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activityText,
  arrivalText,
  dollarsTyped,
  forgetReferralCode,
  keepReferralCode,
  keptReferralCode,
  paymentProblem,
  paymentUrl,
  referralLink,
  sharePercent,
} from './swap-referrals.ts';

const TRANSACTION = `0x${'ab'.repeat(32)}`;

function browserWith(storage: object): void {
  vi.stubGlobal('window', { localStorage: storage });
}

function memory(): object {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the link somebody came through', () => {
  it('is kept until it is handed in, and the first one counts', () => {
    browserWith(memory());
    expect(referralLink('https://example.org', 'abcd2345')).toBe('https://example.org/r/abcd2345');
    keepReferralCode('not a code');
    expect(keptReferralCode()).toBeNull();
    keepReferralCode('abcd2345');
    keepReferralCode('zzzz9999');
    expect(keptReferralCode()).toBe('abcd2345');
    forgetReferralCode();
    expect(keptReferralCode()).toBeNull();
  });

  it('is simply lost in a browser that keeps nothing', () => {
    browserWith({});
    keepReferralCode('abcd2345');
    forgetReferralCode();
    expect(keptReferralCode()).toBeNull();
  });

  it('is explained only to whom it matters', () => {
    expect(arrivalText('accepted')).toContain('Your price does not change');
    expect(arrivalText('own')).toContain('your own link');
    expect((['already', 'swapped', 'unknown'] as const).map(arrivalText)).toEqual([null, null, null]);
  });
});

describe('the book of who to pay', () => {
  it('reads in plain words', () => {
    expect(sharePercent(2500)).toBe('25%');
    expect(sharePercent(1250)).toBe('12.5%');
    expect(activityText(1, 2)).toBe('1 swap by 2 people');
    expect(activityText(0, 1)).toBe('0 swaps by 1 person');
  });

  it('takes a payment only up to what is owed, with its transaction', () => {
    expect(paymentProblem('12,5', TRANSACTION, '12.5')).toBeNull();
    expect(paymentProblem('12.500001', TRANSACTION, '12.5')).toContain('more than');
    expect(paymentProblem('1', `https://example.org/tx/${TRANSACTION}`, '12.5')).toContain('without its link');
    expect(['', '0', '-1', '1.1234567', 'ten'].map(dollarsTyped)).toEqual([null, null, null, null, null]);
    expect(paymentProblem('0', TRANSACTION, '12.5')).toContain('Write the dollars');
  });

  it('links a payment to the explorer of its kind of network', () => {
    expect(paymentUrl(TRANSACTION)).toContain('blockscan.com');
    expect(paymentUrl('5'.repeat(88))).toContain('solscan.io');
  });
});
