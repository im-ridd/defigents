import { base58 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { toHex } from './bytes.ts';
import { evmPrivateKeyFromSeed, solanaPublicKey } from './derivation.ts';
import { InvalidSecretError } from './errors.ts';
import { mnemonicSeed } from './mnemonic.ts';
import { addressesOf, decodeSecret, encodeSecret, exportText, parseImportedSecret, wipeSecret } from './secret.ts';

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
// Hardhat's public account 0, derived from its public phrase (no key literal in the repository).
const HARDHAT_KEY = `0x${toHex(evmPrivateKeyFromSeed(mnemonicSeed('test test test test test test test test test test test junk')))}`;
const SOLANA_SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);

function solanaPair(): Uint8Array {
  const pair = new Uint8Array(64);
  pair.set(SOLANA_SEED);
  pair.set(solanaPublicKey(SOLANA_SEED), 32);
  return pair;
}

describe('imported secrets', () => {
  it('reads a phrase and derives every family', () => {
    const secret = parseImportedSecret(` ${ABANDON} `);
    expect(secret).toEqual({ kind: 'mnemonic', phrase: ABANDON });
    expect(addressesOf(secret)).toEqual({
      evm: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
      solana: 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
      arch: 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115',
    });
  });

  it('reads an EVM key with or without 0x', () => {
    for (const text of [HARDHAT_KEY, HARDHAT_KEY.slice(2).toUpperCase()]) {
      const secret = parseImportedSecret(text);
      expect(addressesOf(secret)).toEqual({ evm: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' });
    }
  });

  it('reads a Solana key pair as base58 (Phantom) or as a byte array (solana-keygen)', () => {
    const expected = base58.encode(solanaPublicKey(SOLANA_SEED));
    for (const text of [base58.encode(solanaPair()), JSON.stringify([...solanaPair()])]) {
      const secret = parseImportedSecret(text);
      expect(secret.kind).toBe('solana-key');
      expect(addressesOf(secret)).toEqual({ solana: expected });
    }
  });

  it('refuses addresses, mismatched pairs, invalid keys and junk without echoing them', () => {
    const address = base58.encode(solanaPublicKey(SOLANA_SEED));
    const broken = solanaPair();
    broken[63] = (broken[63] ?? 0) ^ 1;
    const cases = [
      address,
      base58.encode(broken),
      `0x${'0'.repeat(64)}`,
      `0x${'f'.repeat(64)}`,
      '[1,2,3]',
      '[300]',
      'not a phrase at all',
      ABANDON.replace(/about$/u, 'abandon'),
    ];
    for (const text of cases) {
      let caught: unknown;
      try {
        parseImportedSecret(text);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(InvalidSecretError);
      expect((caught as Error).message).not.toContain(text);
    }
  });
});

describe('stored and exported forms', () => {
  it('round-trips every kind through the sealed encoding', () => {
    for (const text of [ABANDON, HARDHAT_KEY, base58.encode(solanaPair())]) {
      const secret = parseImportedSecret(text);
      const back = decodeSecret(encodeSecret(secret));
      expect(back).toEqual(secret);
    }
  });

  it('exports in the formats other wallets import', () => {
    expect(exportText(parseImportedSecret(ABANDON))).toBe(ABANDON);
    expect(exportText(parseImportedSecret(HARDHAT_KEY.slice(2)))).toBe(HARDHAT_KEY);
    expect(exportText(parseImportedSecret(JSON.stringify([...solanaPair()])))).toBe(base58.encode(solanaPair()));
  });

  it('refuses stored data that is not a secret or whose kind does not match', () => {
    const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
    expect(() => decodeSecret(new TextEncoder().encode('{'))).toThrow(InvalidSecretError);
    expect(() => decodeSecret(encode({ v: 2, kind: 'mnemonic', value: ABANDON }))).toThrow(InvalidSecretError);
    expect(() => decodeSecret(encode({ v: 1, kind: 'evm-key', value: ABANDON }))).toThrow(InvalidSecretError);
  });

  it('wipes byte keys', () => {
    const secret = parseImportedSecret(HARDHAT_KEY);
    wipeSecret(secret);
    expect(secret.kind === 'evm-key' && toHex(secret.privateKey)).toBe('0'.repeat(64));
  });
});
