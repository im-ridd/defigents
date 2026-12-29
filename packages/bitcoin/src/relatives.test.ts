import { describe, expect, it } from 'vitest';
import { isValidBitcoinCashAddress, isValidDashAddress, isValidZcashAddress } from './relatives.ts';

/** The test vectors of the cashaddr specification: the same hash as a Bitcoin address. */
const CASH = 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a';
const CASH_SCRIPT = 'bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq';
const BITCOIN = '1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu';
/** Nobody's: a hash of zeros. */
const DASH = 'XagqqFetxiDb9wbartKDrXgnqLah6SqX2S';
const DASH_SCRIPT = '7SQekjmcMtR25wEPPiL6m1Mb5586R5ut33';
const ZCASH = 't1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs';
/** One of the public funds of Zcash. */
const ZCASH_SCRIPT = 't3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo';

/** The same text with one letter changed. */
const typo = (address: string): string =>
  `${address.slice(0, -3)}${address.at(-3) === 'x' ? 'z' : 'x'}${address.slice(-2)}`;

describe('addresses of the networks made after Bitcoin', () => {
  it.each([
    ['Bitcoin Cash', isValidBitcoinCashAddress, [CASH, CASH_SCRIPT, CASH.split(':')[1] ?? '', CASH.toUpperCase()]],
    ['Dash', isValidDashAddress, [DASH, DASH_SCRIPT]],
    ['Zcash', isValidZcashAddress, [ZCASH, ZCASH_SCRIPT]],
  ])('%s: takes its own, and no typo nor the address of another', (_name, isValid, own) => {
    for (const address of own) {
      expect(isValid(address), address).toBe(true);
      expect(isValid(typo(address)), typo(address)).toBe(false);
    }
    const all = [CASH, CASH_SCRIPT, BITCOIN, DASH, DASH_SCRIPT, ZCASH, ZCASH_SCRIPT, ''];
    for (const address of all.filter((a) => !own.includes(a))) expect(isValid(address), address).toBe(false);
  });

  it('Bitcoin Cash: refuses letters of mixed size and another prefix', () => {
    expect(isValidBitcoinCashAddress(CASH.replace('q', 'Q'))).toBe(false);
    expect(isValidBitcoinCashAddress(CASH.replace('bitcoincash', 'bchtest'))).toBe(false);
  });

  it('Zcash: refuses a shielded address', () => {
    expect(isValidZcashAddress('zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly')).toBe(
      false,
    );
  });
});
