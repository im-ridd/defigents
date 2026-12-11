import { describe, expect, it } from 'vitest';
import {
  confirmationMatches,
  generateMnemonic,
  NEW_PHRASE_WORDS,
  normalizeMnemonic,
  pickConfirmationPositions,
  wordCount,
} from './mnemonic.ts';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('recovery phrases', () => {
  it('creates valid 24-word phrases, a different one every time', () => {
    const first = generateMnemonic();
    const second = generateMnemonic();
    expect(wordCount(first)).toBe(NEW_PHRASE_WORDS);
    expect(normalizeMnemonic(first)).toBe(first);
    expect(second).not.toBe(first);
  });

  it('accepts pasted phrases with capitals and extra spaces', () => {
    expect(normalizeMnemonic(`  ${ABANDON.toUpperCase().replaceAll(' ', '   ')}\n`)).toBe(ABANDON);
  });

  it('refuses a wrong checksum, a wrong length and unknown words', () => {
    expect(normalizeMnemonic(ABANDON.replace(/about$/u, 'abandon'))).toBeUndefined();
    expect(normalizeMnemonic('abandon abandon abandon')).toBeUndefined();
    expect(normalizeMnemonic(ABANDON.replace(/^abandon/u, 'notaword'))).toBeUndefined();
  });
});

describe('confirmation of the saved phrase', () => {
  it('picks two distinct positions within the phrase', () => {
    for (let i = 0; i < 50; i++) {
      const [a, b, ...rest] = pickConfirmationPositions(24);
      expect(rest).toHaveLength(0);
      expect(a).toBeGreaterThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(24);
      expect(a).toBeLessThan(b ?? 0);
    }
  });

  it('matches only the right words at two distinct positions', () => {
    expect(
      confirmationMatches(ABANDON, [
        { position: 1, word: 'abandon' },
        { position: 12, word: ' About ' },
      ]),
    ).toBe(true);
    expect(
      confirmationMatches(ABANDON, [
        { position: 1, word: 'abandon' },
        { position: 12, word: 'abandon' },
      ]),
    ).toBe(false);
    expect(confirmationMatches(ABANDON, [{ position: 1, word: 'abandon' }])).toBe(false);
    expect(
      confirmationMatches(ABANDON, [
        { position: 2, word: 'abandon' },
        { position: 2, word: 'abandon' },
      ]),
    ).toBe(false);
    expect(
      confirmationMatches(ABANDON, [
        { position: 1, word: 'abandon' },
        { position: 13, word: 'abandon' },
      ]),
    ).toBe(false);
  });
});
