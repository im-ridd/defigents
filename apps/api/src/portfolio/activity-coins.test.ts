import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { coinsMoved } from './activity-coins.ts';
import type { AssetMetaRow } from './activity-repository.ts';

const STEEM = 'steem:00000000000000000000000000000000/slip44:135';
const VESTS = 'steem:00000000000000000000000000000000/nai:000000037';
const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const USDC_BASE = 'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const FAKE = 'eip155:1/erc20:0x1111111111111111111111111111111111111111';

const asset = (id: string, symbol: string, more: Partial<AssetMetaRow> = {}): AssetMetaRow => ({
  id,
  symbol,
  name: symbol,
  decimals: 6,
  logoUrl: null,
  spam: false,
  priced: true,
  ...more,
});

const PRICES = new Map([
  [STEEM, decimal('0.2')],
  [VESTS, decimal('0.0001')],
  [USDC, decimal('1')],
  [USDC_BASE, decimal('0.9999')],
]);

describe('the coins of the Activity filter', () => {
  it('makes one coin of its tokens on every network, by name', () => {
    const coins = coinsMoved([asset(USDC, 'USDC'), asset(STEEM, 'STEEM'), asset(USDC_BASE, 'USDC')], PRICES);
    expect(coins.map((c) => c.symbol)).toEqual(['STEEM', 'USDC']);
    expect(new Set(coins[1]?.assetIds)).toEqual(new Set([USDC, USDC_BASE]));
  });

  it('gives each coin its logo, or none', () => {
    const coins = coinsMoved([asset(USDC, 'USDC', { logoUrl: 'usdc.png' }), asset(STEEM, 'STEEM')], PRICES);
    expect(coins.map((c) => c.logoUrl)).toEqual([null, 'usdc.png']);
  });

  it('puts Steem Power with Steem', () => {
    const coins = coinsMoved([asset(VESTS, 'VESTS'), asset(STEEM, 'STEEM')], PRICES);
    expect(coins).toHaveLength(1);
    expect(new Set(coins[0]?.assetIds)).toEqual(new Set([STEEM, VESTS]));
  });

  it('leaves out what is spam, looks like it or has no price, but never a native coin', () => {
    const coins = coinsMoved(
      [
        asset(FAKE, 'USDC', { spam: true }),
        asset(`${FAKE}2`, 'CLAIM AT FAKE.COM', { spam: null }),
        asset(`${FAKE}3`, 'NEW', { priced: false }),
        asset('eip155:7/slip44:60', 'ETH', { priced: false }),
      ],
      PRICES,
    );
    expect(coins.map((c) => c.assetIds)).toEqual([['eip155:7/slip44:60']]);
  });
});
