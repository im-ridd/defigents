import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dollarsTyped,
  keepReferralCode,
  keptReferralCode,
  linkNote,
  paymentProblem,
  paymentUrl,
  personText,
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
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the link somebody came through', () => {
  it('stays in this browser, and the last one counts', () => {
    browserWith(memory());
    expect(referralLink('https://example.org', 'abcd2345')).toBe('https://example.org/r/abcd2345');
    keepReferralCode('not a code');
    expect(keptReferralCode()).toBeNull();
    keepReferralCode('abcd2345');
    keepReferralCode('zzzz9999');
    expect(keptReferralCode()).toBe('zzzz9999');
  });

  it('is simply lost in a browser that keeps nothing', () => {
    browserWith({});
    keepReferralCode('abcd2345');
    expect(keptReferralCode()).toBeNull();
  });

  it('says when it does not count', () => {
    expect(linkNote('approved')).toBeNull();
    expect(linkNote('waiting')).toContain('Waiting for our approval');
    expect(linkNote('refused')).toContain('not approved');
  });
});

describe('the book of who to pay', () => {
  it('reads in plain words', () => {
    expect(sharePercent(2500)).toBe('25%');
    expect(sharePercent(1250)).toBe('12.5%');
    expect(personText('waiting', 0)).toBe('Asks for a link');
    expect(personText('approved', 1)).toBe('1 swap');
    expect(personText('refused', 3)).toBe('Not approved, 3 swaps');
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
