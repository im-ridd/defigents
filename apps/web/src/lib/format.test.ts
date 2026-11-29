import { describe, expect, it } from 'vitest';
import { describeDevice, eventLabel, formatDateTime, sessionMethodLabel } from './format.ts';

describe('format helpers', () => {
  it('describes common devices from the User-Agent', () => {
    const edge =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0';
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(describeDevice(edge)).toBe('Edge su Windows');
    expect(describeDevice(iphone)).toBe('Safari su iOS');
    expect(describeDevice(null)).toBe('Dispositivo sconosciuto');
    expect(describeDevice('curl/8.0')).toBe('Browser');
  });

  it('labels events and session methods in Italian, falling back to the raw value', () => {
    expect(eventLabel('login.passkey')).toBe('Accesso con passkey');
    expect(eventLabel('something.new')).toBe('something.new');
    expect(sessionMethodLabel('recovery')).toBe('codice di recupero');
  });

  it('formats missing dates as a dash', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('2026-11-29T10:00:00Z')).toMatch(/29\/11\/26/);
  });
});
