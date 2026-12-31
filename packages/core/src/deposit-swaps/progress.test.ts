import { describe, expect, it } from 'vitest';
import { renderAlert } from '../alerts/alerts.ts';
import { depositSwapAlert, type DepositSwapAlert } from '../alerts/deposit-swap-alert.ts';
import { assetId, chainId } from '../ids/caip.ts';
import {
  advance,
  awaitsRest,
  hasDeposit,
  isLate,
  lookAgainIn,
  newsOf,
  WAITING,
  type DepositSwapProgress,
} from './progress.ts';

const HOUR = 3_600_000;
const ETH = assetId(chainId('eip155', '42161'), 'slip44', '60');
const NOW = new Date('2026-12-29T12:00:00Z');
const ago = (hours: number): Date => new Date(NOW.getTime() - hours * HOUR);
const at = (stage: DepositSwapProgress['stage'], change: Partial<DepositSwapProgress> = {}): DepositSwapProgress => ({
  ...WAITING,
  stage,
  ...change,
});

describe('what is known of a swap', () => {
  it('keeps a deposit a service lost sight of, and the figures it no longer gives', () => {
    const known = at('received', { received: 5n, depositTx: 'in' });
    expect(advance(known, WAITING)).toBe(known);
    expect(advance(known, at('delivered', { delivered: 9n }))).toEqual(
      at('delivered', { received: 5n, depositTx: 'in', delivered: 9n }),
    );
  });

  it('never changes once it is over, but a failed one may still be sorted out', () => {
    const over = at('delivered', { delivered: 9n });
    expect(advance(over, at('refunded'))).toBe(over);
    expect(advance(at('failed'), at('refunded')).stage).toBe('refunded');
  });

  it('knows when the address took its deposit', () => {
    expect(['waiting', 'expired', 'incomplete', 'received'].map((s) => hasDeposit(s as 'waiting'))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
});

describe('when to look again', () => {
  const times = (closedHoursAgo: number, seenHoursAgo?: number) => ({
    depositBefore: ago(closedHoursAgo),
    seenAt: seenHoursAgo === undefined ? null : ago(seenHoursAgo),
  });

  it('is often while a deposit may come, then rarely, then never', () => {
    expect(lookAgainIn('waiting', times(-1), NOW)).toBe(20_000);
    expect(lookAgainIn('waiting', times(3), NOW)).toBe(20_000);
    expect(lookAgainIn('waiting', times(5), NOW)).toBe(600_000);
    expect(lookAgainIn('waiting', times(97), NOW)).toBeNull();
  });

  it('is often while the swap moves, and stops at the end', () => {
    expect(lookAgainIn('swapping', times(0, 1), NOW)).toBe(15_000);
    expect(lookAgainIn('refunding', times(0, 3), NOW)).toBe(300_000);
    expect(lookAgainIn('failed', times(0, 3), NOW)).toBe(1_800_000);
    expect(lookAgainIn('failed', times(31 * 24, 31 * 24), NOW)).toBeNull();
    for (const stage of ['delivered', 'refunded', 'expired'] as const) {
      expect(lookAgainIn(stage, times(0, 0), NOW)).toBeNull();
    }
  });

  it('is late after two hours, or four times what the service said', () => {
    expect(isLate('swapping', ago(1.9), 60, NOW)).toBe(false);
    expect(isLate('swapping', ago(2.1), 60, NOW)).toBe(true);
    expect(isLate('swapping', ago(3), 3600, NOW)).toBe(false);
    expect(isLate('delivered', ago(9), 60, NOW)).toBe(false);
    expect(isLate('waiting', null, 60, NOW)).toBe(false);
  });
});

describe('what the user is told', () => {
  it('is a deposit once, and every end', () => {
    expect(newsOf('waiting', 'received')).toBe('received');
    expect(newsOf('waiting', 'swapping')).toBe('received');
    expect(newsOf('incomplete', 'swapping')).toBe('received');
    expect(newsOf('received', 'swapping')).toBeNull();
    expect(newsOf('refunding', 'swapping')).toBeNull();
    expect(newsOf('waiting', 'delivered')).toBe('delivered');
    expect(newsOf('swapping', 'swapping')).toBeNull();
    expect(newsOf('waiting', 'expired')).toBeNull();
  });

  const text = (data: Partial<DepositSwapAlert['data']>): string =>
    renderAlert(
      {
        kind: 'swap.progress',
        data: {
          news: 'received',
          sent: '0.02 BTC on Bitcoin',
          promised: '0.62 ETH on Ethereum',
          arrived: null,
          refunded: null,
          trouble: null,
          ...data,
        },
      },
      'https://app.example',
    );

  it('puts what arrived next to what was promised', () => {
    expect(text({ news: 'delivered', arrived: '0.618 ETH' })).toBe(
      '<b>✅ Swap delivered</b>\n0.618 ETH arrived, for 0.02 BTC on Bitcoin.\n' +
        'Promised: about 0.62 ETH on Ethereum.\n<a href="https://app.example/swap">Open DeFiGents</a>',
    );
    expect(text({ news: 'delivered' })).toContain('0.02 BTC on Bitcoin, for about 0.62 ETH on Ethereum.');
  });

  it('says why a swap came back, and what to do when it stopped', () => {
    expect(text({ news: 'refunded', refunded: '0.0199 BTC', trouble: 'price-moved' })).toContain(
      '0.0199 BTC went back to your refund address.\nThe price moved too much before it was swapped.',
    );
    expect(text({ news: 'failed', trouble: 'blocked' })).toContain('reference is on the Swap page');
    expect(text({ news: 'late' })).toContain('It may still arrive by itself');
    expect(text({ news: 'failed', trouble: 'other' })).toContain('write to us');
    expect(text({ news: 'incomplete' })).toContain('goes back to your refund address');
  });

  it('asks for the rest of a deposit only on an address of ours', () => {
    expect([awaitsRest('velora', 'incomplete'), awaitsRest('relay', 'incomplete')]).toEqual([true, false]);
    expect(awaitsRest('velora', 'received')).toBe(false);
    const progress = { ...WAITING, stage: 'incomplete' as const, received: 1n };
    const newsFrom = (provider: string): string | undefined =>
      depositSwapAlert(
        { provider, sell: ETH, buy: ETH, sellAmount: 2n, expectedBuy: 1n, seconds: 60 },
        'received',
        { progress, seenAt: NOW, at: NOW },
        () => undefined,
      )?.data.news;
    expect([newsFrom('velora'), newsFrom('relay')]).toEqual(['rest-missing', 'incomplete']);
    expect(text({ news: 'rest-missing' })).toContain('Send the rest to the same address within ten minutes');
  });
});
