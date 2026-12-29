import type { DepositSwapCoinView, DepositSwapRouteView, DepositSwapView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  arrivalTime,
  bestRoute,
  coinsLike,
  feeBps,
  firstDraft,
  flipped,
  missingLines,
  marketGap,
  marketGapUsd,
  needsReference,
  networksOf,
  noRouteText,
  notReady,
  priceWarning,
  receiveHint,
  refundHint,
  refundOf,
  shareAddress,
  shareUsd,
  shortSummary,
  shortTime,
  swapStatusText,
  withCoin,
} from './deposit-swap.ts';

const coin = (asset: string): DepositSwapCoinView => ({
  asset,
  chain: 'eip155:1',
  network: 'Ethereum',
  symbol: asset,
  decimals: 18,
  logoUrl: null,
  offered: true,
});
const DRAFT = {
  sell: 'btc',
  buy: 'eth',
  typed: '0.5',
  recipient: 'my-eth',
  refundTo: 'my-btc',
  sameRefund: false,
};

describe('the pair of a swap', () => {
  it('starts on the first two coins', () => {
    expect(firstDraft([coin('btc'), coin('eth'), coin('sol')])).toMatchObject({ sell: 'btc', buy: 'eth', typed: '' });
  });

  it('turns round with its addresses, and without the amount of the other coin', () => {
    const other = { ...DRAFT, sell: 'eth', buy: 'btc', typed: '', recipient: 'my-btc', refundTo: 'my-eth' };
    expect(flipped(DRAFT)).toEqual(other);
    expect(withCoin(DRAFT, 'sell', 'eth')).toEqual(other);
    expect(withCoin(DRAFT, 'buy', 'btc')).toEqual(other);
  });

  it('keeps the amount only while the coin sent stays', () => {
    expect(withCoin(DRAFT, 'buy', 'sol')).toEqual({ ...DRAFT, buy: 'sol' });
    expect(withCoin(DRAFT, 'sell', 'sol')).toEqual({ ...DRAFT, sell: 'sol', typed: '' });
    expect(withCoin(DRAFT, 'sell', 'btc')).toBe(DRAFT);
  });
});

describe('where a refund goes', () => {
  const btc = 'bip122:000000000019d6689c085ae165831e93/slip44:0';
  const ltc = 'bip122:12a765e31ffd4059bada1e25190f6e98/slip44:2';
  const eth = 'eip155:1/slip44:60';
  const usdc = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';

  it('knows which coins can share an address', () => {
    expect([shareAddress(eth, usdc), shareAddress(btc, btc)]).toEqual([true, true]);
    expect([shareAddress(btc, eth), shareAddress(btc, ltc)]).toEqual([false, false]);
  });

  it('follows the recipient only when asked, and when the address fits', () => {
    const draft = { ...DRAFT, sell: eth, buy: usdc, recipient: 'mine', refundTo: 'other', sameRefund: true };
    expect(refundOf(draft)).toBe('mine');
    expect(refundOf({ ...draft, sameRefund: false })).toBe('other');
    expect(refundOf({ ...draft, sell: btc })).toBe('other');
  });

  it('keeps the only address when the swap turns round', () => {
    const turned = flipped({ ...DRAFT, sell: eth, buy: usdc, recipient: 'mine', refundTo: '', sameRefund: true });
    expect(turned).toMatchObject({ sell: usdc, buy: eth, recipient: 'mine' });
    expect(refundOf(turned)).toBe('mine');
  });
});

describe('the choice of a coin', () => {
  const on = (symbol: string, network: string): DepositSwapCoinView => ({ ...coin(symbol), chain: network, network });
  const coins = [on('ETH', 'Ethereum'), on('USDC', 'Ethereum'), on('USDC', 'Arbitrum')];

  it('searches the symbol and the network, together too', () => {
    expect(coinsLike(coins, '', null)).toEqual(coins);
    expect(coinsLike(coins, 'usdc arb', null)).toEqual([coins[2]]);
    expect(coinsLike(coins, 'Eth', 'Arbitrum')).toEqual([]);
    expect(coinsLike(coins, ' ', 'Ethereum')).toEqual([coins[0], coins[1]]);
  });

  it('names every network once', () => {
    expect(networksOf(coins).map(({ network }) => network)).toEqual(['Ethereum', 'Arbitrum']);
  });
});

describe('how a quote reads', () => {
  it('sums up time and cost in one line', () => {
    const line = (cost: string | null, seconds: number | null, sentUsd: string | null = '1000'): string =>
      shortSummary({ cost, seconds }, sentUsd, (usd) => `$${usd}`);
    expect(line('0.5', 840)).toBe('Arrives in about 14 min · costs $5');
    expect(line('-0.5', 840)).toBe('Arrives in about 14 min · $5 better than the market');
    expect(line('0.001', 9)).toBe('Arrives in about 9 s · at the market price');
    expect(line('0.5', null, null)).toMatch(/^Time not estimated · costs 0\.50?%$/);
    expect(line(null, 9)).toContain('cost unknown');
  });

  it('warns of a price that is bad, or not known', () => {
    expect(priceWarning('0.8', 'ETH')).toBeNull();
    expect(priceWarning('-4', 'ETH')).toBeNull();
    expect(priceWarning('3.5', 'ETH')).toContain('loses 3.5');
    expect(priceWarning(null, 'ETH')).toContain('ETH');
  });

  it('asks for a wallet, not an exchange, only on TON', () => {
    expect(receiveHint('ton:-239')).toContain('memo');
    expect(receiveHint('eip155:1')).toBeUndefined();
    expect(refundHint({ chain: 'ton:-239', symbol: 'GRAM' })).not.toContain('memo');
  });

  it('says what can go wrong with the addresses of a network, on both sides', () => {
    expect(receiveHint('sui:mainnet')).toContain('Aptos');
    expect(receiveHint('aptos:1')).toContain('Sui');
    expect(refundHint({ chain: 'bip122:00040fe8ec8471911baa1db1266ea15d', symbol: 'ZEC' })).toMatch(
      /your ZEC comes back.*transparent/u,
    );
  });

  it('tells the time in seconds, then in minutes', () => {
    expect([arrivalTime(27.4), arrivalTime(719), arrivalTime(null)]).toEqual([
      'About 27 seconds',
      'About 12 minutes',
      'Not estimated',
    ]);
    expect([shortTime(0.4), shortTime(89), shortTime(1014)]).toEqual(['1 s', '89 s', '17 min']);
  });

  it('compares with the market in both directions', () => {
    const dollars = (usd: string): string => `$${usd}`;
    expect([marketGap('0.4231'), marketGap('-0.085'), marketGap('0.001')]).toEqual(['−0.42%', '+0.09%', '0%']);
    expect(marketGapUsd('0.5', '1000', dollars)).toBe('−$5');
    expect(marketGapUsd('-0.5', '1000', dollars)).toBe('+$5');
    expect(marketGapUsd('0.001', '1000', dollars)).toBe('$0');
    expect(marketGapUsd('0.5', null, dollars)).toBeNull();
    expect(shareUsd('0.5', '1000')).toBe('5');
    expect(shareUsd('0.5', null)).toBeNull();
  });

  it('says first what the user can change', () => {
    expect(
      noRouteText([
        { provider: 'relay', reason: 'unavailable' },
        { provider: 'chainflip', reason: 'too-small' },
      ]),
    ).toContain('too small');
    expect(noRouteText([{ provider: 'relay', reason: 'unavailable' }])).toContain('did not answer');
    expect(noRouteText([{ provider: 'relay', reason: 'unsupported' }])).toContain('Nobody swaps');
    expect(noRouteText([{ provider: 'near-intents', reason: 'fee-too-high' }])).toContain('lower our fee');
    expect(noRouteText([{ provider: 'relay', reason: 'paused' }])).toContain('did not answer');
    expect(noRouteText([{ provider: 'relay', reason: 'off' }])).toContain('turned off');
  });
});

describe('the services without a price', () => {
  it('says why each one, and names together those that never have the coins', () => {
    const missing = [
      { provider: 'jupiter', reason: 'unsupported' },
      { provider: 'relay', reason: 'unavailable' },
      { provider: 'across', reason: 'unsupported' },
      { provider: 'mayan', reason: 'paused' },
      { provider: 'velora', reason: 'off' },
    ] as const;
    expect(missingLines(missing, (id) => id.toUpperCase())).toEqual([
      'RELAY: did not answer.',
      'MAYAN: keeps failing, tried again in a few minutes.',
      'Not for these coins: JUPITER, ACROSS.',
      'Turned off: VELORA.',
    ]);
    expect(missingLines([], String)).toEqual([]);
  });
});

describe('the route offered', () => {
  const route = (provider: string, opens: boolean): DepositSwapRouteView => ({
    provider,
    expectedBuy: '100',
    minBuy: '99',
    seconds: 5,
    cost: null,
    kept: '0',
    opens,
    pricedOnArrival: false,
  });

  it('is the best one that can be opened, or the best price when none can', () => {
    const [dear, cheap] = [route('relay', true), route('chainflip', false)];
    expect(bestRoute([cheap, dear])).toBe(dear);
    expect(bestRoute([cheap])).toBe(cheap);
    expect(bestRoute([])).toBeUndefined();
  });

  it('can be confirmed only with both addresses checked and no fee of ours', () => {
    const ready = { route: route('relay', true), withFee: false, recipient: true, refundTo: true };
    expect(notReady(ready)).toBeNull();
    expect(notReady({ ...ready, route: undefined })).toBe('Type how much to send');
    expect(notReady({ ...ready, route: route('chainflip', false) })).toMatch(/No service/);
    expect(notReady({ ...ready, recipient: undefined })).toBe('Add where to receive');
    expect(notReady({ ...ready, refundTo: false })).toBe('Add a refund address');
    expect(notReady({ ...ready, withFee: true })).toMatch(/fee/);
  });
});

describe('where a swap stands', () => {
  const btc = { ...coin('BTC'), decimals: 8 };
  const eth = coin('ETH');
  type Status = DepositSwapView['status'];
  const swap = (status: Partial<Status>, over: Partial<DepositSwapView> = {}): DepositSwapView => ({
    id: 'id',
    provider: 'relay',
    sell: 'BTC',
    buy: 'ETH',
    sellAmount: '2000000',
    expectedBuy: '620000000000000000',
    minBuy: '610000000000000000',
    pricedOnArrival: true,
    seconds: 600,
    recipient: 'to',
    refundTo: 'back',
    depositAddress: null,
    depositBefore: '2026-12-29T12:30:00Z',
    reference: 'ref',
    createdAt: '2026-12-29T11:55:00Z',
    status: {
      stage: 'waiting',
      over: false,
      late: false,
      silent: false,
      trouble: null,
      received: null,
      refunded: null,
      delivered: null,
      depositTx: null,
      payoutTx: null,
      refundTx: null,
      changedAt: '2026-12-29T11:55:00Z',
      readAt: '2026-12-29T11:59:00Z',
      ...status,
    },
    ...over,
  });
  const read = (view: DepositSwapView) => swapStatusText(view, btc, eth);

  it('changes line with the swap', () => {
    expect(read(swap({}, { depositAddress: 'address' }))).toEqual({
      line: 'Waiting for your deposit',
      tone: 'quiet',
      notes: [],
    });
    expect(read(swap({})).line).toContain('the address is closed');
    expect(read(swap({ stage: 'swapping' }))).toEqual({ line: 'Swapping', tone: 'moving', notes: [] });
    expect(read(swap({ stage: 'delivered', over: true, delivered: '618000000000000000' }))).toEqual({
      line: 'Delivered: 0.618 ETH',
      tone: 'good',
      notes: [],
    });
  });

  it('says why the coins come back', () => {
    const back = read(swap({ stage: 'refunded', over: true, refunded: '1990000', trouble: 'price-moved' }));
    expect(back.line).toBe('Refunded: 0.0199 BTC');
    expect(back.notes).toEqual(['The price moved too much before it was swapped.']);
  });

  it('gives the reference when the service may have to be written to', () => {
    const [stopped, late] = [swap({ stage: 'failed' }), swap({ stage: 'swapping', late: true })];
    expect([needsReference(stopped), needsReference(late), needsReference(swap({}))]).toEqual([true, true, false]);
    expect(read(stopped).line).toBe('Stopped: write to Relay with the reference');
    expect(read(late)).toMatchObject({ tone: 'warning', notes: [expect.stringContaining('Slower')] });
  });

  it('tells when the news may be old', () => {
    expect(read(swap({ silent: true })).notes).toEqual([expect.stringContaining('Relay has not answered since')]);
    expect(read(swap({ silent: true, readAt: null })).notes).toEqual(['Relay has not told us anything yet.']);
  });
});

describe('what we keep', () => {
  it('is typed in percent, up to the most allowed', () => {
    expect(['1', '0', '0.75', '0,5', ' 10 '].map((typed) => feeBps(typed, 1000))).toEqual([100, 0, 75, 50, 1000]);
    expect(['', '10.01', '-1', '0.755', 'one'].map((typed) => feeBps(typed, 1000))).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});
