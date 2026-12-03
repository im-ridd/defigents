import { describe, expect, it } from 'vitest';
import { InvalidIdentifierError } from '../errors.ts';
import { chainId, evmChainId } from '../ids/caip.ts';
import { walletAccount, walletAddress, walletCovers } from './wallet.ts';

const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

describe('walletAddress', () => {
  it('stores EVM addresses lowercase, once for the whole family', () => {
    const wallet = walletAddress('eip155', VITALIK);
    expect(wallet).toEqual({ namespace: 'eip155', address: VITALIK.toLowerCase() });
    expect(walletAccount(wallet, evmChainId(42161))).toBe(`eip155:42161:${VITALIK.toLowerCase()}`);
    expect(walletAccount(wallet, evmChainId(8453))).toBe(`eip155:8453:${VITALIK.toLowerCase()}`);
  });

  it('normalises Steem and Hive account names (lowercase, without @)', () => {
    expect(walletAddress('steem', ' @SteemIt ')).toEqual({ namespace: 'steem', address: 'steemit' });
    expect(walletAddress('hive', 'hiveio')).toEqual({ namespace: 'hive', address: 'hiveio' });
  });

  it('keeps Solana addresses exactly as written (base58 is case-sensitive)', () => {
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(walletAddress('solana', mint)).toEqual({ namespace: 'solana', address: mint });
  });

  it('accepts Bitcoin addresses and extended public keys, bech32 in lowercase', () => {
    expect(walletAddress('bip122', 'BC1QCR8TE4KR609GCAWUTMRZA0J4XV80JY8Z306FYU').address).toBe(
      'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    );
    expect(walletAddress('bip122', '37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf').address).toBe(
      '37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf',
    );
    const zpub =
      'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
    expect(walletAddress('bip122', zpub).address).toBe(zpub);
  });

  it('accepts Cosmos chain accounts in lower case (ADR 0024)', () => {
    expect(walletAddress('cosmos', 'COSMOS1QE2S0GGUW2KHNPFTEQY8MHSH5QTMMUJFCWAGUK').address).toBe(
      'cosmos1qe2s0gguw2khnpfteqy8mhsh5qtmmujfcwaguk',
    );
    expect(() => walletAddress('cosmos', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toThrow();
  });

  it('accepts Kaspa addresses with or without their prefix, stored without (ADR 0025)', () => {
    const payload = 'qpzpfwcsqsxhxwup26r55fd0ghqlhyugz8cp6y3wxuddc02vcxtjg75pspnwz';
    expect(walletAddress('kaspa', `kaspa:${payload}`).address).toBe(payload);
    expect(walletAddress('kaspa', payload.toUpperCase()).address).toBe(payload);
  });

  it('accepts Dogecoin addresses in the same family (ADR 0023)', () => {
    expect(walletAddress('bip122', 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L').address).toBe(
      'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L',
    );
  });

  it('accepts Tron base58 addresses', () => {
    expect(walletAddress('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t').address).toBe(
      'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    );
  });

  it('knows which chains belong to the family', () => {
    const wallet = walletAddress('eip155', VITALIK);
    expect(walletCovers(wallet, evmChainId(1))).toBe(true);
    expect(walletCovers(wallet, chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'))).toBe(false);
    expect(() => walletAccount(wallet, chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'))).toThrow(
      InvalidIdentifierError,
    );
  });

  it.each([
    ['eip155', '0x1234'],
    ['EIP155', VITALIK],
    ['eip155', ''],
    ['solana', 'not valid!'],
    ['solana', '0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl'],
    ['steem', 'ab'],
    ['hive', '1startswithdigit'],
    ['bip122', 'bc1notvalid!'],
    [
      'bip122',
      'tpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZY',
    ],
    ['tron', '0x742d35cc6634c0532925a3b844bc454e4438f44e'],
  ])('rejects %s:%s', (namespace, address) => {
    expect(() => walletAddress(namespace, address)).toThrow(InvalidIdentifierError);
  });
});
