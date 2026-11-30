import { mnemonicToSeedSync } from '@scure/bip39';
import { HDKey } from '@scure/bip32';
import { describe, expect, it } from 'vitest';
import {
  InvalidExtendedKeyError,
  isValidBitcoinAddress,
  isValidBitcoinWallet,
  parseExtendedKey,
} from './derivation.ts';

/**
 * Official test vectors of BIP44/49/84 (public mnemonic "abandon ... about", never a real wallet).
 * The account keys are also re-derived from the mnemonic, so the vectors are checked twice.
 */
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const XPUB =
  'xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj';
const YPUB =
  'ypub6Ww3ibxVfGzLrAH1PNcjyAWenMTbbAosGNB6VvmSEgytSER9azLDWCxoJwW7Ke7icmizBMXrzBx9979FfaHxHcrArf3zbeJJJUZPf663zsP';
const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';

function accountKey(path: string, version: number): string {
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(MNEMONIC), { public: version, private: 0x0488ade4 });
  return root.derive(path).publicExtendedKey;
}

describe('extended public keys', () => {
  it('match the account keys derived from the test mnemonic', () => {
    expect(accountKey("m/44'/0'/0'", 0x0488b21e)).toBe(XPUB);
    expect(accountKey("m/49'/0'/0'", 0x049d7cb2)).toBe(YPUB);
    expect(accountKey("m/84'/0'/0'", 0x04b24746)).toBe(ZPUB);
  });

  it.each([
    [XPUB, 'p2pkh', '1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA'],
    [YPUB, 'p2sh-p2wpkh', '37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf'],
    [ZPUB, 'p2wpkh', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'],
  ])('derives the first receive address of the official vector (%s)', (key, script, first) => {
    const account = parseExtendedKey(key);
    expect(account.script).toBe(script);
    expect(account.address(0, 0)).toBe(first);
  });

  it('derives the first change address of BIP84', () => {
    expect(parseExtendedKey(ZPUB).address(1, 0)).toBe('bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
  });

  it.each([
    ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', true],
    ['37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf', true],
    ['bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', true],
    ['BC1QCR8TE4KR609GCAWUTMRZA0J4XV80JY8Z306FYU', true],
    // BIP86 test vector (Taproot, bech32m).
    ['bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', true],
    ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb', false],
    ['bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyv', false],
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', false],
  ])('checks the checksum of %s', (address, valid) => {
    expect(isValidBitcoinAddress(address)).toBe(valid);
  });

  it('accepts extended keys as wallets', () => {
    expect(isValidBitcoinWallet(ZPUB)).toBe(true);
    expect(isValidBitcoinWallet(`${ZPUB.slice(0, -1)}t`)).toBe(false);
  });

  it('refuses keys with a wrong checksum or an unsupported prefix', () => {
    expect(() => parseExtendedKey(`${ZPUB.slice(0, -1)}t`)).toThrow(InvalidExtendedKeyError);
    expect(() => parseExtendedKey(`t${ZPUB.slice(1)}`)).toThrow(InvalidExtendedKeyError);
  });
});
