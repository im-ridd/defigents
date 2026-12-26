import type { AgentOperationView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { changesLeft, moveStatus, onItsWay, spent, venueMoves } from './venue-progress.ts';

const ARBITRUM = 'eip155:42161';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const WALLET = { id: '00000000-0000-4000-8000-000000000001', name: 'Perps' };
const START = Date.parse('2026-12-25T18:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const iso = (after: number): string => new Date(START + after).toISOString();

function operation(over: Partial<AgentOperationView> = {}): AgentOperationView {
  return {
    id: '00000000-0000-4000-8000-000000000002',
    walletId: WALLET.id,
    kind: 'venue-deposit',
    venue: null,
    chain: ARBITRUM,
    asset: `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`,
    amount: '25000000',
    destination: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
    fee: '1',
    status: 'sent',
    txHash: '0xdeposit',
    error: null,
    createdAt: iso(-2 * SECOND),
    sentAt: iso(0),
    finishedAt: null,
    arrivedAt: null,
    ...over,
  };
}
const withdrawal = (over: Partial<AgentOperationView> = {}): AgentOperationView =>
  operation({ kind: 'venue-withdraw', status: 'confirmed', txHash: null, finishedAt: iso(0), ...over });

function progress(o: AgentOperationView, after: number) {
  const [move] = venueMoves([o], WALLET, START + after);
  if (!move) throw new Error('not shown');
  return move;
}
const states = (o: AgentOperationView, after: number): string[] =>
  progress(o, after).steps.map((s) => `${s.label}: ${s.state}`);

describe('a deposit to a venue, step by step', () => {
  it('leaves the wallet, is confirmed on its chain, then is credited', () => {
    expect(progress(operation(), 5 * SECOND)).toMatchObject({
      title: 'Deposit to Hyperliquid',
      amount: '25 USDC',
      badge: { label: 'Waiting for confirmation', done: false },
      note: 'Arbitrum takes a few seconds.',
    });
    expect(states(operation(), 5 * SECOND)).toEqual([
      'Sent from Perps: done',
      'Being confirmed on Arbitrum: now',
      'Credit on Hyperliquid: next',
    ]);
    const confirmed = operation({ status: 'confirmed', finishedAt: iso(8 * SECOND) });
    expect(progress(confirmed, 20 * SECOND)).toMatchObject({
      badge: { label: 'Being credited' },
      note: 'Hyperliquid usually credits it in about a minute.',
    });
    expect(states(confirmed, 20 * SECOND).slice(1)).toEqual([
      'Confirmed on Arbitrum: done',
      'Being credited on Hyperliquid: now',
    ]);
    const credited = { ...confirmed, arrivedAt: iso(72 * SECOND) };
    expect(progress(credited, 80 * SECOND)).toMatchObject({
      badge: { label: 'Credited', done: true },
      note: 'Credited after 1 min 12 s.',
    });
    expect(states(credited, 80 * SECOND)).toEqual([
      'Sent from Perps: done',
      'Confirmed on Arbitrum: done',
      'Credited on Hyperliquid: done',
    ]);
    expect(progress(credited, 80 * SECOND).steps[1]?.txHash).toBe('0xdeposit');
  });

  it('to Pacifica goes through Solana', () => {
    expect(states(operation({ chain: SOLANA, status: 'confirmed' }), 0).slice(1)).toEqual([
      'Confirmed on Solana: done',
      'Being credited on Pacifica: now',
    ]);
  });

  it('stops where the chain refused it, and says why', () => {
    const failed = operation({ status: 'failed', finishedAt: iso(MINUTE), error: 'The transaction failed on-chain' });
    expect(progress(failed, 2 * MINUTE)).toMatchObject({
      badge: { label: 'Failed', tone: 'bad' },
      note: 'The transaction failed on-chain',
    });
    expect(states(failed, 2 * MINUTE).slice(1)).toEqual(['Failed on Arbitrum: failed', 'Credit on Hyperliquid: next']);
  });
});

describe('a withdrawal from a venue, step by step', () => {
  it('is accepted, then reaches the wallet minutes later', () => {
    expect(progress(withdrawal(), MINUTE)).toMatchObject({
      title: 'Withdrawal from Hyperliquid',
      badge: { label: 'On its way' },
      note: 'Hyperliquid usually pays in 4 to 6 minutes.',
    });
    expect(states(withdrawal(), MINUTE)).toEqual([
      'Accepted by Hyperliquid: done',
      'On its way to Perps on Arbitrum: now',
    ]);
    const paid = withdrawal({ arrivedAt: iso(4 * MINUTE + 21 * SECOND), txHash: '0xpaid' });
    expect(progress(paid, 5 * MINUTE)).toMatchObject({
      badge: { label: 'Arrived' },
      note: 'Arrived after 4 min 21 s. Hyperliquid kept 1 USDC.',
    });
    expect(progress(paid, 5 * MINUTE).steps[1]).toEqual({
      label: 'Arrived in Perps on Arbitrum',
      state: 'done',
      txHash: '0xpaid',
    });
  });

  it('says so when it takes longer than usual', () => {
    expect(progress(withdrawal(), 9 * MINUTE).badge.label).toBe('On its way');
    const late = progress(withdrawal(), 11 * MINUTE);
    expect(late.badge.label).toBe('Taking longer');
    expect(late.note).toMatch(/longer than usual/u);
  });

  it('from Imperial is a transaction of the wallet', () => {
    const imperial = { venue: 'venue:imperial', chain: SOLANA, txHash: 'signature' } as const;
    const sent = withdrawal({ ...imperial, status: 'sent', finishedAt: null });
    expect(progress(sent, 5 * SECOND)).toMatchObject({
      title: 'Withdrawal from Imperial',
      badge: { label: 'Waiting for confirmation' },
      note: 'Solana takes a few seconds.',
    });
    expect(states(sent, 5 * SECOND)).toEqual(['Being confirmed on Solana: now', 'Arrival in Perps: next']);
    expect(changesLeft(sent, START)).toBe(2);
    const arrived = withdrawal({ ...imperial, arrivedAt: iso(12 * SECOND) });
    expect(progress(arrived, 20 * SECOND).note).toBe('Arrived after 12 s.');
    expect(states(arrived, 20 * SECOND)).toEqual(['Confirmed on Solana: done', 'Arrived in Perps: done']);
  });

  it('without an answer from the venue asks to look at the account first', () => {
    const unknown = withdrawal({ status: 'sent', finishedAt: null });
    expect(progress(unknown, MINUTE).badge.label).toBe('No answer yet');
    expect(progress(unknown, MINUTE).note).toMatch(/may or may not have taken/u);
    expect(states(unknown, MINUTE)).toEqual([
      'Waiting for Hyperliquid to accept it: now',
      'Arrival in Perps on Arbitrum: next',
    ]);
  });
});

describe('what the page shows', () => {
  const count = (o: AgentOperationView, after: number): number => venueMoves([o], WALLET, START + after).length;

  it('leaves out plain sends, other wallets and what was refused before it left', () => {
    expect(count(operation({ kind: 'transfer' }), 0)).toBe(0);
    expect(count(operation({ walletId: '00000000-0000-4000-8000-000000000009' }), 0)).toBe(0);
    expect(count(withdrawal({ status: 'failed', sentAt: null }), 0)).toBe(0);
  });

  it('keeps a finished move for five minutes, and one never seen arriving for four hours', () => {
    const paid = withdrawal({ arrivedAt: iso(4 * MINUTE) });
    expect([count(paid, 8 * MINUTE), count(paid, 10 * MINUTE)]).toEqual([1, 0]);
    expect([count(withdrawal(), 3 * HOUR), count(withdrawal(), 5 * HOUR)]).toEqual([1, 0]);
  });
});

describe('the list of the sends', () => {
  const label = (o: AgentOperationView, after: number): string => moveStatus(o, START + after).label;

  it('tells a move that arrived from one on its way', () => {
    expect(label(operation({ kind: 'transfer', status: 'confirmed' }), 0)).toBe('Confirmed');
    expect(label(operation({ status: 'confirmed', arrivedAt: iso(MINUTE) }), HOUR)).toBe('Credited');
    expect(label(withdrawal({ arrivedAt: iso(MINUTE) }), HOUR)).toBe('Arrived');
    // Moves of before the arrivals were recorded, or never seen: only what is known.
    expect(label(withdrawal(), 24 * HOUR)).toBe('Confirmed');
    expect(moveStatus(withdrawal({ status: 'sent' }), START + 24 * HOUR)).toMatchObject({
      label: 'No answer',
      done: true,
    });
  });

  it('counts the changes still to come, down to none', () => {
    const left = (o: AgentOperationView, after = 0): number => changesLeft(o, START + after);
    expect(left(operation({ status: 'preparing', sentAt: null }))).toBe(1);
    expect(left(operation())).toBe(2);
    expect(left(operation({ status: 'confirmed' }))).toBe(1);
    expect(left(operation({ status: 'confirmed', arrivedAt: iso(MINUTE) }))).toBe(0);
    expect(left(withdrawal({ status: 'sent' }))).toBe(1);
    expect(left(operation({ kind: 'transfer' }))).toBe(1);
    // Nobody follows it any more: the page stops asking.
    expect([left(operation(), 5 * HOUR), left(withdrawal(), 5 * HOUR)]).toEqual([0, 0]);
    expect(onItsWay(operation({ kind: 'transfer' }), START)).toBe(false);
  });

  it('writes how long a move took', () => {
    expect([spent(400), spent(45_000), spent(120_000), spent(261_000)]).toEqual(['1 s', '45 s', '2 min', '4 min 21 s']);
  });
});
