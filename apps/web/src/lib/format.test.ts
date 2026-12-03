import { describe, expect, it } from 'vitest';
import {
  describeDevice,
  eventLabel,
  formatDateTime,
  formatPercent,
  formatUsdFine,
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
});
