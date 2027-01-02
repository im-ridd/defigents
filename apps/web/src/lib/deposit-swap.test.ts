import type { DepositSwapCoinView, DepositSwapRouteView, DepositSwapView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  arrivalTime,
  bestRoute,
  canSwap,
  coinsLike,
  contractOf,
  custodyNote,
  feeBps,
  firstDraft,
  flipped,
  missingLines,
  marketGap,
  needsReference,
  networksOf,
  noRouteText,
  notReady,
  priceWarning,
  quotedRecipient,
  receiveHint,
  refundHint,
  refundOf,
  shareAddress,
  shareUsd,
  shortfallNote,
  shortSummary,
  shortTime,
  swapStatusText,
  tokensLike,
  tokenWarning,
  withCoin,
} from './deposit-swap.ts';

const coin = (asset: string): DepositSwapCoinView => ({
  asset,
  chain: 'eip155:1',
  network: 'Ethereum',
  symbol: asset,
  decimals: 18,
  logoUrl: null,
  takenBy: ['near'],
  deliveredBy: ['near'],
  verified: true,
});
const ALL = ['btc', 'eth', 'sol'].map(coin);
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
    expect(withCoin(DRAFT, 'sell', 'eth', ALL)).toEqual(other);
    expect(withCoin(DRAFT, 'buy', 'btc', ALL)).toEqual(other);
  });

  it('keeps the amount only while the coin sent stays', () => {
    expect(withCoin(DRAFT, 'buy', 'sol', ALL)).toEqual({ ...DRAFT, buy: 'sol' });
    expect(withCoin(DRAFT, 'sell', 'sol', ALL)).toEqual({ ...DRAFT, sell: 'sol', typed: '' });
    expect(withCoin(DRAFT, 'sell', 'btc', ALL)).toBe(DRAFT);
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
    expect(coinsLike(coins, ' ')).toEqual(coins);
    expect(coinsLike(coins, 'usdc arb')).toEqual([coins[2]]);
    expect(coinsLike(coins, 'Ethereum')).toEqual([coins[0], coins[1]]);
    expect(coinsLike(coins, 'arbi')).toEqual([coins[2]]);
    expect(coinsLike(coins, 'doge')).toEqual([]);
  });

  it('shows only the coins of the name searched, the closest first, not all those of a network that has it', () => {
    const [weth, ethfi] = [on('WETH', 'Base'), on('ETHFI', 'Arbitrum')];
    expect(coinsLike([weth, ethfi, ...coins], 'eth')).toEqual([coins[0], ethfi, weth]);
    const [ton, usdt] = [on('TON', 'TON'), on('USDT', 'TON')];
    // The whole name of a network: all its coins, its own first.
    expect(coinsLike([usdt, ton, ...coins], 'ton')).toEqual([ton, usdt]);
  });

  it('keeps of the tokens found those with what is searched in their name', () => {
    const token = (symbol: string, fullName: string | null) => ({ ...on(symbol, 'Base'), fullName });
    const [wbtc, coinbase, other] = [token('WBTC', null), token('CBX', 'Coinbase BTC'), token('ODD', 'Odd one')];
    expect(tokensLike([wbtc, coinbase, other], 'btc')).toEqual([wbtc, coinbase]);
    expect(tokensLike([wbtc, coinbase, other], 'wbtc base')).toEqual([wbtc]);
    expect(tokensLike([other], 'base')).toEqual([]);
    const found = { ...other, asset: 'eip155:8453/erc20:0xab' };
    expect(tokensLike([found, other], '0xAB')).toEqual([found]);
  });

  it('finds a token by its contract, and one nobody vouches for only that way', () => {
    const contract = `0x${'aB'.repeat(20)}`;
    const token = { ...on('USDC', 'Ethereum'), asset: `eip155:1/erc20:${contract.toLowerCase()}` };
    const fake = { ...token, verified: false };
    expect(coinsLike([...coins, token], ` ${contract} `)).toEqual([token]);
    expect(coinsLike([...coins, fake], 'usdc')).toEqual([coins[1], coins[2]]);
    expect(coinsLike([...coins, fake], contract)).toEqual([fake]);
    expect(contractOf('eip155:1/slip44:60')).toBeNull();
    expect(contractOf('sui:mainnet/token:0x2%3A%3Asui%3A%3ASUI')).toBe('0x2::sui::SUI');
    expect(tokenWarning(token, [token])).toBeNull();
    expect(tokenWarning(fake, [fake])).toContain('contract on Ethereum');
    // One with the same name on the same network, whichever is the famous one.
    expect(tokenWarning(token, [...coins, token])).toContain('more than one USDC on Ethereum');
    expect(tokenWarning(token, [token, on('USDC', 'Arbitrum')])).toBeNull();
  });

  it('never stands on two coins that cannot be swapped', () => {
    // ETH can only be received: turned round it would be sent, and the first coin that can takes its place.
    const only = ALL.map((c) => (c.asset === 'eth' ? { ...c, takenBy: [] } : c));
    expect(withCoin(DRAFT, 'buy', 'btc', only)).toMatchObject({ sell: 'sol', buy: 'btc', typed: '', refundTo: '' });
    expect(withCoin(DRAFT, 'buy', 'btc', [])).toBe(DRAFT);
    // Another service takes TON, and delivers only SOL.
    const ton = { ...coin('ton'), takenBy: ['other'], deliveredBy: [] };
    const sol = { ...coin('sol'), deliveredBy: ['near', 'other'] };
    const coins = [coin('btc'), coin('eth'), sol, ton];
    expect([canSwap(ton, coin('eth')), canSwap(ton, sol), canSwap(sol, sol)]).toEqual([false, true, false]);
    expect(withCoin(DRAFT, 'sell', 'ton', coins)).toMatchObject({ sell: 'ton', buy: 'sol', recipient: '' });
    expect(firstDraft([ton, ...coins])).toMatchObject({ sell: 'ton', buy: 'sol' });
    expect(firstDraft([{ ...ton, takenBy: [] }, ...coins])).toMatchObject({ sell: 'btc', buy: 'eth' });
  });

  it('names every network once', () => {
    expect(networksOf(coins).map(({ network }) => network)).toEqual(['Ethereum', 'Arbitrum']);
  });
});

describe('how a quote reads', () => {
  it('tells how long it takes, and not what it loses against the market', () => {
    expect(shortSummary({ seconds: 840 })).toBe('Arrives in about 14 min');
    expect(shortSummary({ seconds: null })).toBe('Time not estimated');
  });

  it('warns of a price that is bad, or not known', () => {
    expect(priceWarning({ cost: '0.8', kept: '0' }, 'ETH')).toBeNull();
    expect(priceWarning({ cost: '-4', kept: '0' }, 'ETH')).toBeNull();
    expect(priceWarning({ cost: '3.5', kept: '0' }, 'ETH')).toMatch(/^The price of this swap is worse than usual/u);
    expect(priceWarning({ cost: null, kept: '3' }, 'ETH')).toContain('ETH');
  });

  it('never blames the price for our own fee', () => {
    expect(priceWarning({ cost: '3.4', kept: '3' }, 'ETH')).toBeNull();
    expect(priceWarning({ cost: '10.2', kept: '10' }, 'ETH')).toBeNull();
    expect(priceWarning({ cost: '6.5', kept: '3' }, 'ETH')).not.toBeNull();
  });

  it('asks for a wallet, not an exchange, only on TON', () => {
    expect(receiveHint('ton:-239')).toContain('memo');
    expect(receiveHint('xrpl:0')).toContain('tag');
    expect(receiveHint('stellar:pubnet')).toContain('memo');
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
    expect([marketGap('0.4231'), marketGap('-0.085'), marketGap('0.001')]).toEqual(['−0.42%', '+0.09%', '0%']);
    expect(shareUsd('0.5', '1000')).toBe('5');
    expect(shareUsd('0.5', null)).toBeNull();
  });

  it('tells the smallest minimum of the services, in the coin sent and in dollars', () => {
    const trx = { coin: { symbol: 'TRX', decimals: 6 }, priceUsd: '0.283058' };
    const inDollars = { provider: 'near-intents', reason: 'too-small', minimum: { usd: '100' } } as const;
    const inCoins = { provider: 'chainflip', reason: 'too-small', minimum: { units: '40000000' } } as const;
    const untold = { provider: 'relay', reason: 'too-small' } as const;
    const text = (amount: string): string =>
      `This amount is too small: the minimum for this swap is about ${amount} right now.`;
    expect(noRouteText([untold, inDollars], trx)).toBe(text('354 TRX ($100.00)'));
    expect(noRouteText([inDollars, inCoins], trx)).toBe(text('40 TRX ($11.32)'));
    const unpriced = { ...trx, priceUsd: null };
    expect(noRouteText([inDollars], unpriced)).toBe(text('$100.00'));
    expect(noRouteText([inCoins], unpriced)).toBe(text('40 TRX'));
    const btc = { coin: { symbol: 'BTC', decimals: 8 }, priceUsd: null };
    expect(noRouteText([{ ...inCoins, minimum: { units: '8300' } }], btc)).toBe(text('0.000083 BTC'));
    expect(noRouteText([untold], trx)).toContain('try a larger one');
  });

  it('says first what the user can change', () => {
    const sent = { coin: { symbol: 'BTC', decimals: 8 }, priceUsd: '50000' };
    const noRoute = (missing: Parameters<typeof noRouteText>[0]): string => noRouteText(missing, sent);
    expect(
      noRoute([
        { provider: 'relay', reason: 'unavailable' },
        { provider: 'chainflip', reason: 'too-small' },
      ]),
    ).toContain('too small');
    expect(noRoute([{ provider: 'relay', reason: 'unavailable' }])).toContain('did not arrive');
    expect(noRoute([{ provider: 'relay', reason: 'unsupported' }])).toContain('Nobody swaps');
    expect(noRoute([{ provider: 'near-intents', reason: 'fee-too-high' }])).toContain('Nobody swaps');
    expect(noRoute([{ provider: 'relay', reason: 'paused' }])).toContain('did not arrive');
    expect(noRoute([{ provider: 'relay', reason: 'off' }])).toContain('Nobody swaps');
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

describe('who receives', () => {
  it('is told with the quote only when good, and only where it changes the price', () => {
    const solana = { chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' };
    expect(quotedRecipient(solana, ' somebody ', true)).toEqual({ recipient: 'somebody' });
    for (const valid of [false, undefined]) expect(quotedRecipient(solana, 'somebody', valid)).toEqual({});
    expect(quotedRecipient({ chain: 'eip155:1' }, '0x1', true)).toEqual({});
  });
});

describe('the route offered', () => {
  const route = (provider: string, opens: boolean): DepositSwapRouteView => ({
    provider,
    signed: false,
    expectedBuy: '100',
    minBuy: '99',
    seconds: 5,
    cost: null,
    kept: '0',
    opens,
    pricedOnArrival: false,
    exactAmount: false,
    accountCost: null,
    comesBack: null,
  });

  it('is the best one that can be opened, or the best price when none can', () => {
    const [dear, cheap] = [route('relay', true), route('chainflip', false)];
    expect(bestRoute([cheap, dear])).toBe(dear);
    expect(bestRoute([cheap])).toBe(cheap);
    expect(bestRoute([])).toBeUndefined();
  });

  it('can be confirmed only with both addresses checked', () => {
    const ready = { route: route('relay', true), recipient: true, refundTo: true };
    expect(notReady(ready)).toBeNull();
    expect(notReady({ ...ready, route: undefined })).toBe('Type how much to send');
    expect(notReady({ ...ready, route: route('chainflip', false) })).toMatch(/cannot be done from here/);
    expect(notReady({ ...ready, recipient: undefined })).toBe('Add where to receive');
    expect(notReady({ ...ready, refundTo: false })).toBe('Add a refund address');
  });
});

describe('where a swap stands', () => {
  const btc = { ...coin('BTC'), decimals: 8 };
  const eth = coin('ETH');
  type Status = DepositSwapView['status'];
  const swap = (status: Partial<Status>, over: Partial<DepositSwapView> = {}): DepositSwapView => ({
    id: 'id',
    provider: 'relay',
    signed: false,
    sell: 'BTC',
    buy: 'ETH',
    sellAmount: '2000000',
    expectedBuy: '620000000000000000',
    minBuy: '610000000000000000',
    pricedOnArrival: true,
    exactAmount: false,
    seconds: 600,
    recipient: 'to',
    refundTo: 'back',
    fromGasWallet: false,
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

  it('asks nobody for a deposit that comes from the gas wallet', () => {
    const refill = { signed: true, fromGasWallet: true };
    expect(read(swap({}, refill)).line).toBe('On its way from the gas wallet');
    expect(read(swap({ stage: 'expired', over: true }, refill)).line).toMatch(/^Nothing left the gas wallet/u);
  });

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
    expect(read(stopped).line).toBe('Stopped: write to us with the reference');
    expect(read(late)).toMatchObject({ tone: 'warning', notes: [expect.stringContaining('Slower')] });
  });

  it('tells when the news may be old', () => {
    expect(read(swap({ silent: true })).notes).toEqual([expect.stringContaining('No news of it since')]);
    expect(read(swap({ silent: true, readAt: null })).notes).toEqual(['No news of it yet.']);
  });

  it('never sends to a service whoever swaps through an address of ours', () => {
    const ours = { provider: 'kyberswap', signed: true };
    const late = read(swap({ stage: 'swapping', late: true, silent: true }, ours));
    expect(late.notes).toEqual([
      expect.stringContaining('nothing to do'),
      expect.stringContaining('goes on by itself as soon as we can'),
    ]);
    expect(read(swap({ stage: 'incomplete' }, ours)).line).toContain('send the rest within ten minutes');
    const stopped = read(swap({ stage: 'failed', trouble: 'wrong-coin' }, ours));
    expect(stopped.line).toBe('Stopped: write to us with the reference');
    expect(stopped.notes).toEqual([expect.stringContaining('not lost')]);
    const back = swap({ stage: 'refunded', refunded: '1990000', trouble: 'wrong-amount' }, ours);
    expect(read(back).notes).toEqual(['The amount that arrived was not the one agreed.']);
  });

  it('says who holds the coins meanwhile', () => {
    expect(custodyNote(true)).toContain('an address of DeFiGents');
    expect(custodyNote(false)).toContain('a service we use holds your coins, not DeFiGents');
    const notes = [
      { signed: true, exactAmount: false },
      { signed: false, exactAmount: false },
      { signed: false, exactAmount: true },
    ].map(shortfallNote);
    expect(notes).toEqual([
      expect.stringContaining('it comes back'),
      expect.stringContaining('it may come back'),
      expect.stringContaining('even a larger one, is not swapped'),
    ]);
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
