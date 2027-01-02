import type { OwnSwapCostView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { costTitle, hitchText, lasted, sentLines, signedCost, stageText, swappedThrough } from './swap-costs.ts';

const at = (seconds: number): string => new Date(Date.UTC(2026, 11, 30, 18, 0, seconds)).toISOString();
type Sent = OwnSwapCostView['transactions'][number];
const sent = (from: number, to: number | null, change: Partial<Sent> = {}): Sent => ({
  purpose: 'gas',
  provider: null,
  status: to === null ? 'pending' : 'confirmed',
  hash: '0x1',
  sentAt: at(from),
  endedAt: to === null ? null : at(to),
  paidUsd: null,
  ...change,
});
const SWAP: OwnSwapCostView = {
  id: 'one',
  createdAt: at(0),
  seenAt: at(0),
  stage: 'delivered',
  chain: 'eip155:42161',
  sell: { symbol: 'USDC', network: 'Arbitrum', decimals: 6 },
  buy: { symbol: 'ETH', network: 'Arbitrum', decimals: 18 },
  sellAmount: '30000000',
  fromGasWallet: false,
  feeApart: false,
  spent: { networkUsd: '0.01', unusedUsd: '0', backUsd: '0.02', walletUsd: '0.01', feeUsd: '0', complete: true },
  transactions: [
    sent(0, 6, { paidUsd: '0.0004' }),
    sent(8, 24, { purpose: 'swap', provider: 'kyberswap', paidUsd: '0.012' }),
    sent(26, 100, { purpose: 'fee' }),
  ],
  hitches: [],
};

describe('what our swaps cost', () => {
  it('names the swap, and says how long the user waited', () => {
    expect(costTitle(SWAP)).toBe('30 USDC to ETH on Arbitrum');
    expect(costTitle({ sell: null, buy: null, sellAmount: '1' })).toBe('A coin to another coin');
    // Our own part, after them, does not count.
    expect(stageText(SWAP)).toBe('Delivered in 24 s');
    expect(stageText({ ...SWAP, stage: 'swapping' })).toBe('Swapping');
    const back = [sent(5, 70, { purpose: 'refund' })];
    expect(stageText({ ...SWAP, stage: 'refunded', transactions: back })).toBe('Refunded in 1 min 10 s');
  });

  it('tells who gave the price, once there is a swap', () => {
    expect(swappedThrough(SWAP)).toBe('KyberSwap');
    expect(swappedThrough({ transactions: SWAP.transactions.slice(0, 1) })).toBeNull();
  });

  it('tells the pace and the cost of each transaction', () => {
    const lines = sentLines(SWAP);
    expect(lines.map(({ label, pace, wrong }) => [label, pace, wrong])).toEqual([
      ['Gas sent to the address', 'Sent at once, confirmed in 6 s', false],
      ['Swap with KyberSwap', 'Sent after 2 s, confirmed in 16 s', false],
      ['Our part to the gas wallet', 'Sent after 2 s, confirmed in 1 min 14 s', true],
    ]);
    expect(lines.map((line) => line.cost)).toEqual(['$0.0004', '$0.012', 'Being read']);
  });

  it('tells our fee from the gas when each goes its own way', () => {
    const transactions = [sent(0, 1, { purpose: 'repay' }), sent(1, 2, { purpose: 'fee' })];
    expect(sentLines({ ...SWAP, feeApart: true, transactions }).map(({ label }) => label)).toEqual([
      'Gas paid back to the gas wallet',
      'Our fee to your wallet',
    ]);
  });

  it('shows what went wrong', () => {
    const tried = [
      sent(0, 5, { status: 'failed', paidUsd: '0.1' }),
      sent(6, 9, { status: 'dropped' }),
      sent(200, null),
    ];
    expect(sentLines({ feeApart: false, seenAt: at(0), transactions: tried })).toMatchObject([
      { pace: 'Sent at once, undone by the network in 5 s', cost: '$0.1', wrong: true },
      { pace: 'Sent after 1 s, lost in 3 s', cost: 'Nothing', wrong: true },
      { pace: 'Sent after 3 min 11 s, on its way', cost: 'On its way', wrong: true },
    ]);
  });

  it('says in plain words what held a swap up', () => {
    const hitch = { step: 'swap', reason: 'price-moved', message: 'x', times: 3, firstAt: at(0), lastAt: at(45) };
    expect(hitchText(hitch)).toBe('No route gave the price agreed, 3 times in 45 s');
    expect(hitchText({ ...hitch, reason: 'NEW_CODE', times: 1 })).toBe('Something else went wrong, once');
  });

  it('writes times and small amounts', () => {
    expect([0.4, 60, 125, 4800].map(lasted)).toEqual(['0 s', '1 min', '2 min 5 s', '1 h 20 min']);
    expect(['0.0041', '-0.31', '0'].map(signedCost)).toEqual(['+$0.0041', '−$0.31', '$0.00']);
  });
});
