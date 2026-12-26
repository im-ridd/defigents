import type { PortfolioResponse, WalletLookResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { arrivalLines, arrivals, lookEffect } from './live-wallet.ts';

type Asset = PortfolioResponse['assets'][number];

const BASE = 'eip155:8453';
const USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const ETH = `${BASE}/slip44:60`;

const asset = (assetId: string, amount: string, over: Partial<Asset> = {}): Asset => ({
  assetId,
  chainId: BASE,
  symbol: assetId === ETH ? 'ETH' : 'USDC',
  name: null,
  logoUrl: null,
  spam: false,
  amount,
  decimals: 6,
  priceUsd: '1',
  valueUsd: amount,
  change24hUsd: null,
  wallets: [],
  ...over,
});

const seen = (...assets: Asset[]) => ({ assets, byChain: [{ chainId: BASE, name: 'Base', valueUsd: '1' }] });

describe('arrivals', () => {
  it('tells what came in, exactly, on a coin held before or new', () => {
    expect(arrivals(seen(asset(USDC, '100.1')), seen(asset(ETH, '0.5'), asset(USDC, '125.1')))).toEqual([
      { assetId: ETH, symbol: 'ETH', chain: 'Base', amount: '0.5' },
      { assetId: USDC, symbol: 'USDC', chain: 'Base', amount: '25.0' },
    ]);
  });

  it('says nothing when a balance stays or goes down', () => {
    expect(arrivals(seen(asset(USDC, '100')), seen(asset(USDC, '100')))).toEqual([]);
    expect(arrivals(seen(asset(USDC, '100'), asset(ETH, '1')), seen(asset(USDC, '40')))).toEqual([]);
  });

  it('leaves out interest, dust and spam, not a coin without a price', () => {
    expect(arrivals(seen(asset(USDC, '1000')), seen(asset(USDC, '1000.02')))).toEqual([]);
    expect(arrivals(seen(), seen(asset(USDC, '0.001')))).toEqual([]);
    expect(arrivals(seen(), seen(asset(USDC, '500', { spam: true })))).toEqual([]);
    expect(arrivals(seen(), seen(asset(USDC, '0.001', { priceUsd: null })))).toHaveLength(1);
  });
});

describe('arrivalLines', () => {
  const came = { assetId: USDC, symbol: 'USDC', chain: 'Base', amount: '25.0', look: 3 };
  const lines = (look: number, brings: string | null = null) =>
    arrivalLines([came], look, [{ brings }]).map((l) => `${l.state}: ${l.text}`);

  it('says it is seen, then arrived once the next look still finds it', () => {
    expect(lines(3)).toEqual(['busy: 25 USDC seen on Base: being confirmed']);
    expect(lines(4)).toEqual(['done: 25 USDC arrived on Base']);
  });

  it('leaves a withdrawal from a venue to its own line', () => {
    expect(lines(4, USDC.toUpperCase())).toEqual([]);
  });
});

describe('lookEffect', () => {
  const answer = (over: Partial<WalletLookResponse> = {}): WalletLookResponse => ({
    live: true,
    holdings: 'a',
    changed: false,
    pricedAt: '2026-12-25T12:00:00.000Z',
    ...over,
  });

  it('reads the values again after the first answer, then only when prices move', () => {
    expect(lookEffect(undefined, answer())).toBe('priced');
    expect(lookEffect(undefined, answer({ pricedAt: null }))).toBe('priced');
    expect(lookEffect(answer(), answer())).toBe('none');
    expect(lookEffect(answer(), answer({ pricedAt: '2026-12-25T12:01:00.000Z' }))).toBe('priced');
  });

  it('reads the whole page again when the balances changed, here or elsewhere', () => {
    expect(lookEffect(undefined, answer({ changed: true }))).toBe('moved');
    expect(lookEffect(answer(), answer({ holdings: 'b' }))).toBe('moved');
  });

  it('does nothing without an answer from the worker', () => {
    expect(lookEffect(answer(), answer({ live: false, holdings: null, pricedAt: null }))).toBe('none');
  });
});
