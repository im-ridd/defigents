import { describe, expect, it } from 'vitest';
import { isValidTronAddress } from './address.ts';

describe('isValidTronAddress', () => {
  it.each([
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', true],
    ['T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb', true],
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u', false],
    ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', false],
  ])('%s → %s', (address, valid) => {
    expect(isValidTronAddress(address)).toBe(valid);
  });
});
