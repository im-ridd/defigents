import { describe, expect, it } from 'vitest';
import { InvalidIdentifierError } from '../errors.ts';
import {
  accountId,
  assetId,
  chainId,
  evmChainId,
  isEvmChain,
  nativeAssetId,
  parseAccountId,
  parseAssetId,
  parseChainId,
} from './caip.ts';

const USDC_ARBITRUM = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const SOLANA_MAINNET = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');

describe('CAIP-2 chain id', () => {
  it('builds and parses EVM chain ids', () => {
    expect(evmChainId(42161)).toBe('eip155:42161');
    expect(parseChainId('eip155:42161')).toEqual({ namespace: 'eip155', reference: '42161' });
    expect(isEvmChain(evmChainId(1))).toBe(true);
    expect(isEvmChain(SOLANA_MAINNET)).toBe(false);
  });

  it.each(['eip155', 'EIP155:1', 'eip155:1:2', 'ab:1', `eip155:${'1'.repeat(33)}`])('rejects "%s"', (value) => {
    expect(() => parseChainId(value)).toThrow(InvalidIdentifierError);
  });

  it('rejects non-positive EVM chain ids', () => {
    expect(() => evmChainId(0)).toThrow(InvalidIdentifierError);
    expect(() => evmChainId(1.5)).toThrow(InvalidIdentifierError);
  });
});

describe('CAIP-10 account id', () => {
  it('lowercases EVM addresses so the same account always has one id', () => {
    const id = accountId(evmChainId(42161), USDC_ARBITRUM);
    expect(id).toBe(`eip155:42161:${USDC_ARBITRUM.toLowerCase()}`);
    expect(parseAccountId(id)).toEqual({ chainId: 'eip155:42161', address: USDC_ARBITRUM.toLowerCase() });
  });

  it('keeps case-sensitive addresses of other families untouched', () => {
    // USDC mint on Solana: a public, mixed-case base58 address.
    const address = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(parseAccountId(accountId(SOLANA_MAINNET, address)).address).toBe(address);
  });

  it('rejects malformed EVM addresses', () => {
    expect(() => accountId(evmChainId(1), '0x1234')).toThrow(InvalidIdentifierError);
    expect(() => parseAccountId('eip155:1:not-an-address')).toThrow(InvalidIdentifierError);
  });
});

describe('CAIP-19 asset id', () => {
  it('builds ERC-20 and native asset ids', () => {
    expect(assetId(evmChainId(42161), 'erc20', USDC_ARBITRUM)).toBe(
      `eip155:42161/erc20:${USDC_ARBITRUM.toLowerCase()}`,
    );
    expect(nativeAssetId(evmChainId(1), 60)).toBe('eip155:1/slip44:60');
  });

  it('round-trips through the parser', () => {
    const id = assetId(evmChainId(8453), 'erc20', USDC_ARBITRUM);
    expect(parseAssetId(id)).toEqual({
      chainId: 'eip155:8453',
      assetNamespace: 'erc20',
      assetReference: USDC_ARBITRUM.toLowerCase(),
    });
  });

  it.each(['eip155:1', 'eip155:1/erc20', 'eip155:1/erc20:0x12', '/erc20:0x0'])('rejects "%s"', (value) => {
    expect(() => parseAssetId(value)).toThrow(InvalidIdentifierError);
  });
});
