import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { restOf, swapReach, swapSteps, takesTheRest } from './swap-steps.ts';

const coin = (symbol: string, decimals: number): DepositSwapCoinView => ({
  asset: symbol,
  chain: symbol === 'USDC' ? 'eip155:42161' : 'eip155:1',
  network: symbol,
  symbol,
  decimals,
  logoUrl: null,
  takenBy: [],
  deliveredBy: [],
  verified: true,
});
const usdc = coin('USDC', 6);
const eth = coin('ETH', 18);

const swap = (status: Partial<DepositSwapView['status']>, signed = true): DepositSwapView => ({
  id: 'id',
  provider: signed ? 'kyberswap' : 'relay',
  signed,
  sell: 'USDC',
  buy: 'ETH',
  sellAmount: '250000000',
  expectedBuy: '74800000000000000',
  minBuy: '74000000000000000',
  seconds: 60,
  recipient: 'to',
  refundTo: 'back',
  fromGasWallet: false,
  pricedOnArrival: false,
  exactAmount: false,
  depositAddress: 'here',
  depositBefore: '2026-12-31T12:30:00Z',
  reference: 'ref',
  createdAt: '2026-12-31T12:00:00Z',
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
    changedAt: '2026-12-31T12:00:00Z',
    readAt: '2026-12-31T12:00:00Z',
    ...status,
  },
});
const steps = (view: DepositSwapView) => swapSteps(view, usdc, eth);
const states = (view: DepositSwapView): string =>
  steps(view)
    .map(({ id, state }) => `${id} ${state}`)
    .join(', ');

describe('the steps of a swap', () => {
  it('are the same ones from the deposit to the delivery', () => {
    expect(states(swap({}))).toBe('deposit now, confirm next, swap next, deliver next');
    expect(states(swap({ stage: 'received' }))).toBe('deposit done, confirm now, swap next, deliver next');
    expect(states(swap({ stage: 'swapping' }))).toBe('deposit done, confirm done, swap now, deliver next');
    expect(states(swap({ stage: 'delivered', over: true }))).toBe(
      'deposit done, confirm done, swap done, deliver done',
    );
  });

  it('say what arrived and what was delivered, each with its transaction', () => {
    const done = steps(
      swap({ stage: 'delivered', over: true, delivered: '74900000000000000', depositTx: '0x1', payoutTx: '0x2' }),
    );
    expect(done.map(({ title }) => title)).toEqual([
      '250 USDC arrived',
      'Confirmed by the network',
      'Swapped for ETH',
      '0.0749 ETH at your address',
    ]);
    // Our swap pays the address itself: its transaction stands under the swap, what arrived under the delivery.
    expect(done.map(({ link }) => link)).toEqual([
      { label: 'Transaction', url: 'https://arbiscan.io/tx/0x1' },
      null,
      { label: 'Transaction', url: 'https://etherscan.io/tx/0x2' },
      { label: 'Your address', url: 'https://etherscan.io/address/to#tokentxns' },
    ]);
  });

  it('show the delivery of its own where there is one', () => {
    const paid = { stage: 'delivered', over: true, payoutTx: '0x2' } as const;
    const links = (view: DepositSwapView, bought: DepositSwapCoinView) =>
      swapSteps(view, usdc, bought).map(({ link }) => link?.url ?? null);
    expect(links(swap(paid, false), eth)).toEqual([null, null, null, 'https://etherscan.io/tx/0x2']);
    const sol = { ...eth, chain: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' };
    expect(links(swap(paid), sol)).toEqual([null, null, null, 'https://solscan.io/tx/0x2']);
    const native = { ...eth, asset: 'eip155:1/slip44:60' };
    expect(links(swap(paid), native).at(-1)).toBe('https://etherscan.io/address/to#internaltx');
    expect(links(swap({ stage: 'swapping' }), native)).toEqual([null, null, null, null]);
  });

  it('end with the refund when the coins come back, and say why under the swap', () => {
    const back = swap({ stage: 'refunding', trouble: 'price-moved' });
    expect(states(back)).toBe('deposit done, swap wrong, refund now');
    expect(steps(back).map(({ notes }) => notes.length)).toEqual([0, 1, 0]);
    const over = swap({ stage: 'refunded', over: true, refunded: '249000000' });
    expect(states(over)).toBe('deposit done, swap wrong, refund done');
    expect(steps(over).at(-1)?.title).toBe('Refunded: 249 USDC');
  });

  it('stop where the swap stopped', () => {
    expect(states(swap({ stage: 'expired', over: true }))).toBe('deposit wrong');
    expect(states(swap({ stage: 'failed' }))).toBe('deposit done, confirm done, swap wrong');
    expect(states(swap({ stage: 'incomplete' }))).toBe('deposit wrong, confirm next, swap next, deliver next');
    expect(states(swap({ stage: 'incomplete' }, false))).toBe('deposit wrong');
  });

  it('tell how long it takes only while it is on time', () => {
    const notes = (late: boolean) => steps(swap({ stage: 'swapping', late }))[2]?.notes;
    expect(notes(false)).toEqual(['Usually about 60 s from the deposit']);
    expect(notes(true)).toEqual([expect.stringContaining('Slower')]);
  });
});

describe('how far a swap is', () => {
  it('goes from nothing sent to delivered, in amber when something is wrong', () => {
    expect(swapReach(swap({}))).toEqual({ percent: 0, tone: 'moving' });
    expect(swapReach(swap({ stage: 'swapping' })).percent).toBeGreaterThan(
      swapReach(swap({ stage: 'received' })).percent,
    );
    expect(swapReach(swap({ stage: 'delivered', over: true }))).toEqual({ percent: 100, tone: 'good' });
    expect(swapReach(swap({ stage: 'swapping', late: true })).tone).toBe('warning');
    expect(swapReach(swap({ stage: 'refunding' })).tone).toBe('warning');
  });
});

describe('the rest of a deposit', () => {
  it('can follow only at an address of ours, when less than agreed arrived', () => {
    expect(takesTheRest(swap({ stage: 'incomplete' }))).toBe(true);
    expect(takesTheRest(swap({ stage: 'incomplete' }, false))).toBe(false);
    expect(takesTheRest(swap({ stage: 'waiting' }))).toBe(false);
  });

  it('is exactly what is missing, and is not told when unknown or nothing', () => {
    expect(restOf(swap({ stage: 'incomplete', received: '200000001' }))).toBe('49999999');
    expect(restOf(swap({ stage: 'incomplete' }))).toBeNull();
    expect(restOf(swap({ stage: 'incomplete', received: '250000000' }))).toBeNull();
  });
});
