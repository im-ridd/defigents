import type { ActivityMovement } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { swapResult } from './swap-result.ts';

const USDT = 'eip155:1/erc20:0xdac17f958d2ee523a2206206994597c13d831ec7';
const WBTC = 'eip155:1/erc20:0x2260fac5e5542a773aa44fbcf7dfdea52b8afab4';
const move = (assetId: string, amount: string, spam = false): ActivityMovement => ({
  assetId,
  symbol: null,
  name: null,
  logoUrl: null,
  amount,
  raw: amount.replace('.', ''),
  spam,
});
const prices = (entries: [string, string][]) => new Map(entries.map(([id, usd]) => [id, decimal(usd)]));

describe('swapResult', () => {
  it('USDT for BTC a week ago, BTC lower today: the swap is behind keeping the USDT', () => {
    const item = { kind: 'swap' as const, movements: [move(USDT, '-1000'), move(WBTC, '0.01')] };
    const result = swapResult(
      item,
      prices([
        [USDT, '1'],
        [WBTC, '90000'],
      ]),
      prices([[USDT, '1']]),
    );
    expect(result).toEqual({ thenUsd: '1000', keptUsd: '1000', receivedUsd: '900', resultUsd: '-100' });
  });

  it('leaves out spam, other kinds, and swaps of a coin without a price', () => {
    const now = prices([[USDT, '1']]);
    const swap = { kind: 'swap' as const, movements: [move(USDT, '-5'), move(WBTC, '0.1')] };
    expect(swapResult(swap, now, new Map())).toBeNull();
    expect(swapResult({ ...swap, kind: 'send' }, now, new Map())).toBeNull();
    const withSpam = { kind: 'swap' as const, movements: [move(USDT, '-5'), move(USDT, '5'), move(WBTC, '1', true)] };
    expect(swapResult(withSpam, now, new Map())).toMatchObject({ thenUsd: null, resultUsd: '0' });
  });
});
