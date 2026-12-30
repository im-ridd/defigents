import { describe, expect, it } from 'vitest';
import {
  describeDevice,
  eventLabel,
  formatAgo,
  formatDateTime,
  formatPercent,
  formatPrice,
  formatMoment,
  formatMoney,
  moneyFormat,
  formatUsdFine,
  plural,
  sessionMethodLabel,
} from './format.ts';
import { incomeLabel } from './income.ts';

describe('format helpers', () => {
  it('describes common devices from the User-Agent', () => {
    const edge =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0';
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(describeDevice(edge)).toBe('Edge on Windows');
    expect(describeDevice(iphone)).toBe('Safari on iOS');
    expect(describeDevice(null)).toBe('Unknown device');
    expect(describeDevice('curl/8.0')).toBe('Browser');
  });

  it('labels events and session methods in English, falling back to the raw value', () => {
    expect(eventLabel('login.passkey')).toBe('Signed in with passkey');
    expect(eventLabel('something.new')).toBe('something.new');
    expect(sessionMethodLabel('recovery')).toBe('recovery code');
  });

  it('formats missing dates as a dash', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('2026-11-29T10:00:00Z')).toMatch(/Nov 29, 2026/);
  });

  it('formats percentages and names income sources', () => {
    expect(formatPercent('12.1')).toBe('12.1%');
    expect(formatPercent('24333.33')).toBe('24,333.33%');
    expect(incomeLabel({ type: 'delegation', counterparty: 'cur8' })).toBe('Delegation rewards from @cur8');
    expect(incomeLabel({ type: 'interest', counterparty: null })).toBe('Savings interest');
  });

  it('shows small dollar changes with their digits, larger ones in cents', () => {
    expect(formatUsdFine('0.004567')).toBe('$0.00457');
    expect(formatUsdFine('12.345')).toBe('$12.35');
    expect(formatUsdFine('1234')).toBe('$1,234.00');
  });

  it('writes the moment of a chart point with its year, and the time only for hours', () => {
    expect(formatMoment('2026-12-04T10:00:00Z', true)).toMatch(/^Dec 4, 2026, \d{1,2}:00 [AP]M$/);
    expect(formatMoment('2026-12-04T00:00:00Z', false)).toMatch(/^Dec [34], 2026$/);
  });

  it('shows amounts in euros and bitcoin', () => {
    expect(formatMoney('eur', 1234.5)).toBe('€1,234.50');
    expect(formatMoney('eur', 0.004567, 'fine')).toBe('€0.00457');
    expect(formatMoney('eur', 12500, 'compact')).toBe('€12.5K');
    expect(formatMoney('btc', 0.0123456789)).toBe('₿0.0123457');
    expect(formatMoney('btc', 0.0123456789, 'compact')).toBe('₿0.0123');
  });
});

describe('formatPrice', () => {
  it('writes a market price with at most 6 significant digits and no added cents', () => {
    expect(formatPrice('95000')).toBe('$95,000');
    expect(formatPrice('3412.5')).toBe('$3,412.5');
    expect(formatPrice('0.421357')).toBe('$0.421357');
    expect(formatPrice('105432.7')).toBe('$105,433');
  });
});

describe('formatAgo', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  it('says roughly how long ago', () => {
    expect(formatAgo(null, now)).toBe('—');
    expect(formatAgo('2026-12-05T11:59:50Z', now)).toBe('just now');
    expect(formatAgo('2026-12-05T11:48:00Z', now)).toBe('12 min ago');
    expect(formatAgo('2026-12-05T09:00:00Z', now)).toBe('3 h ago');
    expect(formatAgo('2026-12-03T12:00:00Z', now)).toBe('2 d ago');
  });
});

describe('moneyFormat', () => {
  it('gives the same text as formatMoney, in two parts', () => {
    for (const currency of ['usd', 'eur', 'btc'] as const) {
      for (const amount of [27213.71, 0.004567, 1, 0]) {
        for (const style of ['full', 'fine', 'compact'] as const) {
          const { prefix, options } = moneyFormat(currency, amount, style);
          expect(prefix + new Intl.NumberFormat('en-US', options).format(amount)).toBe(
            formatMoney(currency, amount, style),
          );
        }
      }
    }
  });
});

describe('plural', () => {
  it('names one and many', () => {
    expect([plural(1, 'wallet'), plural(3, 'wallet')]).toEqual(['1 wallet', '3 wallets']);
  });
});
