import type { SwapTokensResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import type { SendableAsset } from './agents-send.ts';
import {
  decimalAbove,
  orderKindFor,
  orderSign,
  orderSlippage,
  orderSlippageChoices,
  parsePrice,
  pricedPair,
  priceNow,
  reachedNow,
  receivedAt,
  worstPriceOf,
  defaultBuy,
  invertedPair,
  quoteIsStale,
  slippageLabel,
  swapAssetInfo,
  swapBuyAssets,
  swapRate,
  swapSellAssets,
  swapStatus,
} from './agents-swap.ts';

const BASE = 'eip155:8453';
const ETH = `${BASE}/slip44:60`;
const USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const DEGEN = `${BASE}/erc20:0x4ed4e862860bed51a9570b96d89af5e1b0efefed`;

function held(asset: string, over: Partial<SendableAsset> = {}): SendableAsset {
  return {
    family: 'eip155',
    chain: BASE,
    chainName: 'Base',
    asset,
    symbol: 'X',
    decimals: 18,
    amount: '1',
    contract: null,
    logoUrl: null,
    priceUsd: '1',
    valueUsd: '1',
    ...over,
  };
}

const offer: SwapTokensResponse = {
  chains: [
    {
      chain: BASE,
      name: 'Base',
      tokens: [
        { asset: ETH, symbol: 'ETH', decimals: 18, logoUrl: null, priceUsd: '3000' },
        { asset: USDC, symbol: 'USDC', decimals: 6, logoUrl: 'usdc.png', priceUsd: '1' },
      ],
    },
  ],
};

describe('swapSellAssets', () => {
  it('keeps only what is held on a chain a route serves', () => {
    const onGnosis = held('eip155:100/slip44:700', { chain: 'eip155:100' });
    expect(swapSellAssets([held(ETH), onGnosis], offer).map((a) => a.asset)).toEqual([ETH]);
  });
});

describe('swapBuyAssets', () => {
  it('offers the curated tokens first, then the others held on the chain, never the one sold', () => {
    const eth = held(ETH, { symbol: 'ETH' });
    const list = swapBuyAssets(eth, [eth, held(DEGEN, { symbol: 'DEGEN', amount: '50' })], offer);
    expect(list.map((a) => a.symbol)).toEqual(['USDC', 'DEGEN']);
    expect(list[1]?.held).toBe('50');
  });

  it('shows what the wallet already holds of a curated token, matching EVM contracts without case', () => {
    const usdc = held(USDC.toUpperCase().replace('EIP155', 'eip155'), { symbol: 'USDC', amount: '12.5' });
    const list = swapBuyAssets(held(DEGEN), [usdc, held(DEGEN)], offer);
    expect(list.map((a) => [a.symbol, a.held, a.native])).toEqual([
      ['ETH', null, true],
      ['USDC', '12.5', false],
    ]);
  });

  it('starts on a token for the coin, on the coin for a token', () => {
    const holdings = [held(ETH), held(DEGEN)];
    expect(defaultBuy(held(ETH), swapBuyAssets(held(ETH), holdings, offer))?.asset).toBe(USDC);
    expect(defaultBuy(held(DEGEN), swapBuyAssets(held(DEGEN), holdings, offer))?.asset).toBe(ETH);
  });

  it('turns the pair round only when the wallet holds what it bought (3-10g)', () => {
    const eth = held(ETH, { symbol: 'ETH' });
    const usdc = held(USDC.toUpperCase().replace('EIP155', 'eip155'), { symbol: 'USDC', amount: '12.5' });
    expect(invertedPair(eth, { asset: USDC }, [eth, usdc], offer)).toEqual({ sell: usdc.asset, buy: ETH });
    expect(invertedPair(eth, { asset: USDC }, [eth], offer)).toBeNull();
  });

  it('offers nothing on a chain without routes', () => {
    expect(swapBuyAssets(held(ETH, { chain: 'eip155:1' }), [], offer)).toEqual([]);
  });
});

describe('swapRate', () => {
  it('gives what one whole coin buys, to six significant digits', () => {
    expect(swapRate('1000000000000000000', 18, '3412500000', 6)).toBe('3412.5');
    expect(swapRate('2000000', 6, '1000000000000000', 18)).toBe('0.0005');
    expect(swapRate('3', 0, '10', 0)).toBe('3.33333');
  });

  it('keeps the digits of a tiny rate and refuses a zero amount', () => {
    expect(swapRate('1000000', 6, '7', 18)).toBe('0.000000000000000007');
    expect(swapRate('0', 6, '7', 18)).toBeNull();
  });
});

describe('labels', () => {
  it('reads slippage, quote age and statuses', () => {
    expect(slippageLabel(50)).toBe('0.5%');
    expect(decimalAbove('512.4', '500')).toBe(true);
    expect(decimalAbove('500.00', '500')).toBe(false);
    expect(decimalAbove('499.999', '500')).toBe(false);
    expect(slippageLabel(100)).toBe('1%');
    expect(quoteIsStale(0, 30_000)).toBe(false);
    expect(quoteIsStale(0, 30_001)).toBe(true);
    expect(swapStatus('approving')).toMatchObject({ done: false, tone: 'warn' });
    expect(swapStatus('expired').done).toBe(true);
  });

  it('finds what a past swap moved in the offer or the holdings', () => {
    expect(swapAssetInfo(USDC, offer, [])).toMatchObject({ symbol: 'USDC', decimals: 6 });
    expect(swapAssetInfo(DEGEN, offer, [held(DEGEN, { symbol: 'DEGEN' })])).toMatchObject({ symbol: 'DEGEN' });
    expect(swapAssetInfo(DEGEN, undefined, [])).toBeUndefined();
  });
});

describe('synthetic orders (3-9)', () => {
  it('reads a typed price', () => {
    expect(parsePrice(' 3000 ')).toBe('3000');
    expect(parsePrice('0,035')).toBe('0.035');
    expect(parsePrice('007.5')).toBe('7.5');
    expect(parsePrice('0')).toBeNull();
    expect(parsePrice('3,000.5')).toBeNull();
    expect(parsePrice(`1.${'1'.repeat(19)}`)).toBeNull();
    expect(parsePrice('-1')).toBeNull();
  });

  it('prices the token that is not a dollar, a stop the token sold', () => {
    expect(orderKindFor('limit', 'ETH', 'USDC')).toBe('limit-sell');
    expect(orderKindFor('limit', 'USDC', 'ETH')).toBe('limit-buy');
    expect(orderKindFor('limit', 'ETH', 'cbBTC')).toBe('limit-sell');
    expect(orderKindFor('stop', 'USDC', 'ETH')).toBe('stop-loss');
    expect(pricedPair('limit-buy', 'USDC', 'ETH')).toEqual({ priced: 'ETH', other: 'USDC' });
    expect(pricedPair('stop-loss', 'ETH', 'USDC')).toEqual({ priced: 'ETH', other: 'USDC' });
    expect(orderSign('limit-sell')).toBe('≥');
    expect(orderSign('stop-loss')).toBe('≤');
  });

  it('sets the worst price on the side of the user', () => {
    expect(worstPriceOf('stop-loss', '3000', 50)).toBe('2985');
    expect(worstPriceOf('limit-buy', '3000', 50)).toBe('3015');
    expect(worstPriceOf('limit-sell', '0.035', 30)).toBe('0.034895');
    // 1/3 of a unit cannot be kept: a sale rounds up, a purchase down.
    expect(worstPriceOf('stop-loss', '1', 1)).toBe('0.9999');
    expect(worstPriceOf('limit-sell', '0.000000000000000003', 50)).toBe('0.000000000000000003');
  });

  it('reads the price now, what an order brings, and whether it is already reached', () => {
    expect(priceNow('3400', '1')).toBe('3400');
    expect(priceNow('3400', '97000')).toBe('0.0350515');
    expect(priceNow(null, '1')).toBeNull();
    expect(receivedAt('stop-loss', '0.1', '3000')).toBe('300');
    expect(receivedAt('limit-buy', '1000', '3200')).toBe('0.3125');
    expect(reachedNow('limit-sell', '3400', '3400')).toBe(true);
    expect(reachedNow('limit-sell', '3500', '3400')).toBe(false);
    expect(reachedNow('stop-loss', '3000', '3400')).toBe(false);
    expect(reachedNow('limit-buy', '3500', '3400')).toBe(true);
  });

  it('offers a stop loss more room to its worst price than a limit', () => {
    expect(orderSlippageChoices('stop-loss')).toEqual([100, 300, 500]);
    expect(orderSlippageChoices('limit-sell')).toEqual([30, 50, 100]);
    expect(orderSlippage('stop-loss', null)).toBe(300);
    expect(orderSlippage('limit-buy', null)).toBe(50);
    expect(orderSlippage('stop-loss', 500)).toBe(500);
    // A limit's 0.3% is not offered to a stop loss: it falls back to the default.
    expect(orderSlippage('stop-loss', 30)).toBe(300);
    expect(orderSlippage('limit-sell', 100)).toBe(100);
  });
});
