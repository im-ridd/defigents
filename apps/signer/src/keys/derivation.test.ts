import { describe, expect, it } from 'vitest';
import { toHex } from './bytes.ts';
import {
  evmAddressFromPrivateKey,
  evmPrivateKeyFromSeed,
  slip10Ed25519,
  solanaAddressFromSeed,
  solanaPublicKey,
  solanaSeedFromSeed,
  toChecksumAddress,
} from './derivation.ts';
import { mnemonicSeed } from './mnemonic.ts';

// Public test phrases only: the BIP-39 "abandon … about" vector and Hardhat's default accounts.
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const HARDHAT = 'test test test test test test test test test test test junk';

const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));

describe('EVM derivation', () => {
  it('finds the first MetaMask account of known phrases', () => {
    expect(evmAddressFromPrivateKey(evmPrivateKeyFromSeed(mnemonicSeed(ABANDON)))).toBe(
      '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
    );
    const hardhat = evmPrivateKeyFromSeed(mnemonicSeed(HARDHAT));
    expect(toHex(hardhat)).toBe('ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
    expect(evmAddressFromPrivateKey(hardhat)).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  });

  it('writes addresses with the EIP-55 checksum (vectors from the EIP)', () => {
    for (const address of [
      '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
      '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
      '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
      '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
    ]) {
      expect(toChecksumAddress(address.toLowerCase())).toBe(address);
    }
    expect(() => toChecksumAddress('0x1234')).toThrow(RangeError);
  });
});

describe('Solana derivation', () => {
  it('follows SLIP-0010 for ed25519 (test vector 1)', () => {
    const seed = fromHex('000102030405060708090a0b0c0d0e0f');
    expect(toHex(slip10Ed25519(seed, 'm'))).toBe('2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7');
    expect(toHex(solanaPublicKey(slip10Ed25519(seed, 'm')))).toBe(
      'a4b2856bfec510abab89753fac1ac0e1112364e7d250545963f135f2a33188ed',
    );
    expect(toHex(slip10Ed25519(seed, "m/0'"))).toBe('68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3');
  });

  it("finds Phantom's first account of the abandon phrase", () => {
    expect(solanaAddressFromSeed(solanaSeedFromSeed(mnemonicSeed(ABANDON)))).toBe(
      'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
    );
  });

  it('refuses paths with normal (not hardened) steps', () => {
    expect(() => slip10Ed25519(fromHex('00'.repeat(16)), "m/44'/501'/0")).toThrow(RangeError);
  });
});
