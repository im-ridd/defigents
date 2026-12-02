import { sha256 } from '@noble/hashes/sha2';
import { createBase58check } from '@scure/base';
import { mnemonicToSeedSync } from '@scure/bip39';
import { HDKey } from '@scure/bip32';
import { describe, expect, it } from 'vitest';
import {
  InvalidExtendedKeyError,
  isValidBitcoinAddress,
  isValidBitcoinWallet,
  accountKeys,
  type AccountKey,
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

/** BIP86 account key (Taproot), exported with the plain `xpub` prefix as wallets do. */
const TAPROOT_XPUB =
  'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ';

/** The same key with the `xpub` version bytes, as Ledger Live or Sparrow export a SegWit account. */
function asXpub(key: string): string {
  const codec = createBase58check(sha256);
  const bytes = codec.decode(key);
  bytes.set([0x04, 0x88, 0xb2, 0x1e], 0);
  return codec.encode(bytes);
}

function only(key: string): AccountKey {
  const [account] = accountKeys(key);
  if (!account) throw new Error('no account');
  return account;
}

function byScript(key: string, script: string): AccountKey | undefined {
  return accountKeys(key).find((a) => a.script === script);
}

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
    [TAPROOT_XPUB, 'p2tr', 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'],
  ])('derives the first receive address of the official vector (%s)', (key, script, first) => {
    expect(byScript(key, script)?.address(0, 0)).toBe(first);
  });

  it('derives the first change address of BIP84 and BIP86', () => {
    expect(only(ZPUB).address(1, 0)).toBe('bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
    expect(byScript(TAPROOT_XPUB, 'p2tr')?.address(1, 0)).toBe(
      'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7',
    );
  });

  it('reads an xpub as every script type: a SegWit account exported as xpub is found', () => {
    expect(accountKeys(XPUB).map((a) => a.script)).toEqual(['p2wpkh', 'p2pkh', 'p2tr', 'p2sh-p2wpkh']);
    expect(byScript(asXpub(ZPUB), 'p2wpkh')?.address(0, 0)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    expect(accountKeys(YPUB).map((a) => a.script)).toEqual(['p2sh-p2wpkh']);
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
    expect(() => accountKeys(`${ZPUB.slice(0, -1)}t`)).toThrow(InvalidExtendedKeyError);
    expect(() => accountKeys(`t${ZPUB.slice(1)}`)).toThrow(InvalidExtendedKeyError);
  });
});
