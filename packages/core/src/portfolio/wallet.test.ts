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

  it('keeps other families as written', () => {
    expect(walletAddress('steem', ' steemit ')).toEqual({ namespace: 'steem', address: 'steemit' });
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
  ])('rejects %s:%s', (namespace, address) => {
    expect(() => walletAddress(namespace, address)).toThrow(InvalidIdentifierError);
  });
});
