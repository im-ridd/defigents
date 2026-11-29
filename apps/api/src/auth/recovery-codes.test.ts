import { describe, expect, it } from 'vitest';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  newRecoveryCodeSet,
  normalizeRecoveryCode,
} from './recovery-codes.ts';

describe('recovery codes', () => {
  it('generates distinct, unambiguous, grouped codes', () => {
    const codes = generateRecoveryCodes(50);
    expect(new Set(codes).size).toBe(50);
    for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
  });

  it('normalises what users type', () => {
    expect(normalizeRecoveryCode('abcd-efgh-jkmn-pqrs')).toBe('ABCDEFGHJKMNPQRS');
    expect(normalizeRecoveryCode(' abcd efgh jkmn pqrs ')).toBe('ABCDEFGHJKMNPQRS');
    expect(normalizeRecoveryCode('OOOO-IIII-LLLL-0000')).toBe('0000111111110000');
  });

  it('rejects anything that cannot be a code', () => {
    for (const input of [
      '',
      'short',
      'ABCD-EFGH-JKMN-PQR',
      'ABCD-EFGH-JKMN-PQRSX',
      'UUUU-UUUU-UUUU-UUUU',
      'ABCD-EFGH-JKMN-PQR!',
    ]) {
      expect(normalizeRecoveryCode(input)).toBeUndefined();
    }
  });

  it('stores hashes that match the normalised input', () => {
    const { codes, hashes } = newRecoveryCodeSet(3);
    expect(hashes).toHaveLength(3);
    const typed = normalizeRecoveryCode((codes[0] ?? '').toLowerCase());
    expect(typed && hashRecoveryCode(typed)).toBe(hashes[0]);
    expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
  });
});
