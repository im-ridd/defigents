import { describe, expect, it } from 'vitest';
import { amount } from '../amount.ts';
import { assetId, chainId } from '../ids/caip.ts';
import {
  minimumBuy,
  needsMandate,
  orderMandateRefusals,
  swapMandateRefusals,
  type MandatedOrder,
  type OrderMandate,
  type SwapMandate,
} from './mandate.ts';
import { BTC, d, ETH, SOL_PACIFICA } from './trading-fixtures.test-support.ts';
import { HYPERLIQUID } from '../smart-money/model.ts';

const now = new Date(Date.UTC(2026, 11, 15, 12));

const mandate: OrderMandate = {
  kind: 'orders',
  id: 'm1',
  venue: HYPERLIQUID,
  markets: [{ asset: BTC, venueRef: '0', maxBuyPrice: d('100000'), minSellPrice: null }],
  sides: ['buy'],
  maxOrderNotional: d('500'),
  maxTotalNotional: d('800'),
  maxLeverage: 3,
  crossMargin: false,
  reduceOnly: false,
  expiresAt: new Date(now.getTime() + 3_600_000),
};

const order: MandatedOrder = {
  venue: HYPERLIQUID,
  market: BTC,
  side: 'buy',
  size: d('0.004'),
  price: d('100000'),
  reduceOnly: false,
};

describe('order mandates', () => {
  it('lets an order inside the mandate through', () => {
    expect(orderMandateRefusals(mandate, order, d('0'), 2, now)).toEqual([]);
    expect(orderMandateRefusals(mandate, order, d('400'), null, now)).toEqual([]);
  });

  it('refuses whatever falls outside it', () => {
    const expired = new Date(mandate.expiresAt.getTime());
    expect(orderMandateRefusals(mandate, order, d('0'), null, expired)).toEqual(['expired']);
    expect(orderMandateRefusals(mandate, { ...order, venue: SOL_PACIFICA.venue }, d('0'), null, now)).toEqual([
      'wrong-venue',
    ]);
    expect(orderMandateRefusals(mandate, { ...order, market: ETH }, d('0'), null, now)).toEqual(['market']);
    expect(orderMandateRefusals(mandate, { ...order, side: 'sell' }, d('0'), null, now)).toEqual([
      'side',
      'worse-price',
    ]);
    expect(orderMandateRefusals(mandate, { ...order, size: d('0.006') }, d('0'), null, now)).toEqual([
      'order-too-large',
    ]);
    expect(orderMandateRefusals(mandate, order, d('401'), null, now)).toEqual(['total-exceeded']);
    expect(
      orderMandateRefusals(mandate, { ...order, price: d('100001'), size: d('0.001') }, d('0'), null, now),
    ).toEqual(['worse-price']);
    expect(orderMandateRefusals(mandate, order, d('0'), 4, now)).toEqual(['leverage']);
  });

  it('reads the bound the other way for sells, and holds a stop mandate to reduce-only', () => {
    const markets = [{ asset: BTC, venueRef: '0', maxBuyPrice: null, minSellPrice: d('90000') }];
    const stops: OrderMandate = { ...mandate, sides: ['sell'], markets, reduceOnly: true };
    const stop = { ...order, side: 'sell' as const, price: d('90000'), reduceOnly: true };
    expect(orderMandateRefusals(stops, stop, d('0'), null, now)).toEqual([]);
    expect(orderMandateRefusals(stops, { ...stop, price: d('89999') }, d('0'), null, now)).toEqual(['worse-price']);
    expect(orderMandateRefusals(stops, { ...stop, reduceOnly: false }, d('0'), null, now)).toEqual(['reduce-only']);
  });

  it('wants a floor for a sell that opens risk, and none for a buy or a reducing sell', () => {
    const open: OrderMandate = {
      ...mandate,
      sides: ['buy', 'sell'],
      markets: [{ asset: BTC, venueRef: '0', maxBuyPrice: null, minSellPrice: null }],
    };
    const sell = { ...order, side: 'sell' as const, price: d('1'), size: d('0.001') };
    expect(orderMandateRefusals(open, sell, d('0'), null, now)).toEqual(['worse-price']);
    expect(orderMandateRefusals(open, { ...sell, reduceOnly: true }, d('0'), null, now)).toEqual([]);
    expect(orderMandateRefusals(open, { ...order, price: d('150000'), size: d('0.001') }, d('0'), null, now)).toEqual(
      [],
    );
  });

  it('asks a mandate only of what opens risk', () => {
    expect(needsMandate({ reduceOnly: true })).toBe(false);
    expect(needsMandate({ reduceOnly: false })).toBe(true);
  });
});

describe('swap mandates', () => {
  const solana = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
  const sol = assetId(solana, 'slip44', '501');
  // The public mint of USDC on Solana.
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const usdc = assetId(solana, 'token', mint);
  const swapMandate: SwapMandate = {
    kind: 'swap',
    id: 's1',
    chain: solana,
    sell: sol,
    buy: usdc,
    maxSell: 2_000_000_000n,
    // 140 USDC per SOL: 280 USDC for the 2 SOL of the mandate.
    minBuy: 280_000_000n,
    exit: false,
    expiresAt: new Date(now.getTime() + 60_000),
  };
  const swap = {
    chain: solana,
    sellAsset: sol,
    buyAsset: usdc,
    sell: amount(1_000_000_000n, 9),
    minBuy: amount(140_000_000n, 6),
  };

  it('holds the least received to the worst price, and the total sold to the mandate', () => {
    expect(swapMandateRefusals(swapMandate, swap, 0n, now)).toEqual([]);
    expect(swapMandateRefusals(swapMandate, { ...swap, minBuy: amount(139_999_999n, 6) }, 0n, now)).toEqual([
      'worse-price',
    ]);
    expect(swapMandateRefusals(swapMandate, swap, 1_000_000_001n, now)).toEqual(['total-exceeded']);
    expect(swapMandateRefusals(swapMandate, { ...swap, buyAsset: sol }, 0n, now)).toEqual(['market']);
  });

  it('works out the least a swap must give, rounded up', () => {
    expect(minimumBuy(amount(1_000_000_000n, 9), d('140'), 6)).toEqual(amount(140_000_000n, 6));
    expect(minimumBuy(amount(1n, 9), d('140.5'), 6)).toEqual(amount(1n, 6));
    expect(minimumBuy(amount(1_500_000_000n, 9), d('0.0000001'), 6)).toEqual(amount(1n, 6));
  });
});
