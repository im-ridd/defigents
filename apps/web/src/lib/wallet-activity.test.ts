import type { ActivityItem, AgentOperationView, SwapOrderView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { walletActivity, type OwnMove, type WalletActivityLists } from './wallet-activity.ts';

const WALLET = '00000000-0000-4000-8000-000000000001';
const ARBITRUM = 'eip155:42161';
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
const at = (minute: number): string => `2026-12-31T10:${String(minute).padStart(2, '0')}:00.000Z`;
const NOW = Date.parse('2026-12-31T12:00:00.000Z');

function item(hash: string, minute: number): ActivityItem {
  return {
    walletId: WALLET,
    walletLabel: 'Trading',
    chainId: ARBITRUM,
    chainName: 'Arbitrum',
    hash,
    block: '1',
    ts: at(minute),
    kind: 'send',
    reward: null,
    fee: null,
    counterparty: null,
    complete: true,
    movements: [],
    swap: null,
  };
}

function send(id: string, minute: number, over: Partial<AgentOperationView> = {}): OwnMove {
  const operation: AgentOperationView = {
    id,
    walletId: WALLET,
    kind: 'transfer',
    venue: null,
    chain: ARBITRUM,
    asset: USDC,
    amount: '1000000',
    destination: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
    fee: '1',
    status: 'confirmed',
    txHash: null,
    error: null,
    createdAt: at(minute),
    sentAt: null,
    finishedAt: null,
    arrivedAt: null,
    ...over,
  };
  return { kind: 'send', operation };
}

function swap(id: string, minute: number, over: Partial<SwapOrderView> = {}): OwnMove {
  const order: SwapOrderView = {
    id,
    chain: ARBITRUM,
    sell: USDC,
    buy: `${ARBITRUM}/slip44:60`,
    amount: '1000000',
    minBuy: '1',
    quotedBuy: '2',
    slippageBps: 50,
    status: 'confirmed',
    kind: 'market',
    triggerPrice: null,
    worstPrice: null,
    triggeredAt: null,
    triggeredPrice: null,
    missedAt: null,
    provider: null,
    txHash: null,
    approveTxHash: null,
    reason: null,
    cancellable: false,
    cancelRequested: false,
    expiresAt: at(59),
    createdAt: at(minute),
    finishedAt: null,
    ...over,
  };
  return { kind: 'swap', swap: order };
}

const id = (own: OwnMove): string => (own.kind === 'send' ? own.operation.id : own.swap.id);

/** The lists in short: under way, then each entry with what the app adds to it. */
function short({ underWay, past }: WalletActivityLists): { underWay: string[]; past: string[] } {
  return {
    underWay: underWay.map(id),
    past: past.map((entry) => {
      if (entry.kind === 'own') return id(entry.own);
      return entry.own === null ? entry.item.hash : `${entry.item.hash} + ${id(entry.own)}`;
    }),
  };
}

describe('the activity of a managed wallet', () => {
  it('tells once what is both a transaction and a move of the app', () => {
    const lists = walletActivity(
      [item('0xAB', 30), item('0xcd', 20), item('0xef', 10)],
      true,
      [send('sent', 29, { txHash: '0xab' }), swap('swapped', 9, { txHash: '0xef' })],
      NOW,
    );
    expect(short(lists)).toEqual({ underWay: [], past: ['0xAB + sent', '0xcd', '0xef + swapped'] });
  });

  it("does not mix two of Solana's signatures that differ only by case", () => {
    const lists = walletActivity([item('5Ab', 30)], true, [send('sent', 29, { txHash: '5aB' })], NOW);
    expect(short(lists).past).toEqual(['5Ab', 'sent']);
  });

  it('puts first what is not finished, and does not repeat it among the transactions', () => {
    const lists = walletActivity(
      [item('0x2', 30), item('0x1', 20)],
      false,
      [swap('armed', 1, { status: 'armed' }), swap('sent', 30, { status: 'sent', txHash: '0x2' })],
      NOW,
    );
    expect(short(lists)).toEqual({ underWay: ['armed', 'sent'], past: ['0x1'] });
  });

  it('puts what came to nothing at its place in time', () => {
    const lists = walletActivity(
      [item('0x3', 30), item('0x1', 10)],
      true,
      [
        swap('expired', 5, { status: 'expired', finishedAt: at(20) }),
        send('failed', 1, { status: 'failed', sentAt: at(2), error: 'refused' }),
      ],
      NOW,
    );
    expect(short(lists).past).toEqual(['0x3', 'expired', '0x1', 'failed']);
  });

  it('keeps what is older than the transactions read so far for their page', () => {
    const own = [swap('old', 5, { status: 'failed' }), swap('recent', 25, { status: 'failed' })];
    const items = [item('0x3', 30), item('0x2', 20)];
    expect(short(walletActivity(items, false, own, NOW)).past).toEqual(['0x3', 'recent', '0x2']);
    expect(short(walletActivity([...items, item('0x1', 1)], true, own, NOW)).past).toEqual([
      '0x3',
      'recent',
      '0x2',
      'old',
      '0x1',
    ]);
  });

  it('shows the moves of the app when no transaction was read yet', () => {
    expect(short(walletActivity([], true, [send('sent', 1)], NOW)).past).toEqual(['sent']);
  });
});
