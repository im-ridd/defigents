import { describe, expect, it } from 'vitest';
import { isValidSolanaAddress } from './address.ts';

describe('isValidSolanaAddress', () => {
  it.each([
    ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', true],
    ['11111111111111111111111111111111', true],
    // A Tron address is base58 too, but decodes to 25 bytes.
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', false],
    ['0x1234', false],
  ])('%s → %s', (address, valid) => {
    expect(isValidSolanaAddress(address)).toBe(valid);
  });
});
