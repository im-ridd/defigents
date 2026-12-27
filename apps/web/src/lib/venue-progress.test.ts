import type { AgentOperationView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { changesLeft, moveStatus, onItsWay, venueMoves } from './venue-progress.ts';

const ARBITRUM = 'eip155:42161';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const WALLET = '00000000-0000-4000-8000-000000000001';
const START = Date.parse('2026-12-25T18:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const iso = (after: number): string => new Date(START + after).toISOString();

function operation(over: Partial<AgentOperationView> = {}): AgentOperationView {
  return {
    id: '00000000-0000-4000-8000-000000000002',
    walletId: WALLET,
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

function line(o: AgentOperationView, after: number): string {
  const [move] = venueMoves([o], WALLET, START + after);
  return move === undefined ? 'nothing' : `${move.state}: ${move.text}`;
}

describe('the line of a deposit to a venue', () => {
  it('follows it from the chain to the venue, then goes away', () => {
    expect(line(operation(), 5 * SECOND)).toBe('busy: 25 USDC to Hyperliquid: being confirmed on Arbitrum');
    const confirmed = operation({ status: 'confirmed', finishedAt: iso(8 * SECOND) });
    expect(line(confirmed, 20 * SECOND)).toBe('busy: 25 USDC to Hyperliquid: being credited, usually about a minute');
    const credited = { ...confirmed, arrivedAt: iso(72 * SECOND) };
    expect(line(credited, 80 * SECOND)).toBe('done: 25 USDC credited on Hyperliquid');
    expect(line(credited, 103 * SECOND)).toBe('nothing');
  });

  it('to Pacifica does not say how long it takes', () => {
    expect(line(operation({ chain: SOLANA, status: 'confirmed' }), 0)).toBe(
      'busy: 25 USDC to Pacifica: being credited',
    );
  });

  it('says why the chain refused it, for longer', () => {
    const failed = operation({ status: 'failed', finishedAt: iso(MINUTE), error: 'the transaction failed on-chain' });
    expect(line(failed, 5 * MINUTE)).toBe(
      'failed: Deposit of 25 USDC to Hyperliquid failed: the transaction failed on-chain',
    );
    expect(line(failed, 7 * MINUTE)).toBe('nothing');
  });
});

describe('the line of a withdrawal from a venue', () => {
  it('says what the venue kept once it arrived', () => {
    expect(line(withdrawal(), MINUTE)).toBe('busy: 25 USDC from Hyperliquid: on its way, usually 4 to 6 minutes');
    const paid = withdrawal({ arrivedAt: iso(4 * MINUTE + 21 * SECOND), txHash: '0xpaid' });
    expect(line(paid, 4 * MINUTE + 30 * SECOND)).toBe('done: 25 USDC from Hyperliquid arrived, less its fee of 1 USDC');
  });

  it('says so when it takes longer than usual', () => {
    expect(line(withdrawal(), 9 * MINUTE)).toMatch(/^busy/u);
    expect(line(withdrawal(), 11 * MINUTE)).toMatch(/^warn: 25 USDC from Hyperliquid: taking longer than usual/u);
  });

  it('from Imperial is a transaction of the wallet', () => {
    const imperial = { venue: 'venue:imperial', chain: SOLANA, txHash: 'signature' } as const;
    const sent = withdrawal({ ...imperial, status: 'sent', finishedAt: null });
    expect(line(sent, 5 * SECOND)).toBe('busy: 25 USDC from Imperial: being confirmed on Solana');
    expect(changesLeft(sent, START)).toBe(2);
    const arrived = withdrawal({ ...imperial, arrivedAt: iso(12 * SECOND) });
    expect(line(arrived, 20 * SECOND)).toBe('done: 25 USDC from Imperial arrived');
  });

  it('without an answer from the venue asks to look at the account first', () => {
    const unknown = withdrawal({ status: 'sent', finishedAt: null });
    expect(line(unknown, MINUTE)).toMatch(/^warn: Hyperliquid did not answer .* look at the account/u);
  });
});

describe('what the page shows', () => {
  const count = (o: AgentOperationView, after: number): number => venueMoves([o], WALLET, START + after).length;

  it('leaves out plain sends, other wallets and what was refused before it left', () => {
    expect(count(operation({ kind: 'transfer' }), 0)).toBe(0);
    expect(count(operation({ walletId: '00000000-0000-4000-8000-000000000009' }), 0)).toBe(0);
    expect(count(withdrawal({ status: 'failed', sentAt: null }), 0)).toBe(0);
  });

  it('keeps one never seen arriving for four hours', () => {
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
});

describe('the line of money on its way to Arch or back', () => {
  const base = 'eip155:8453';

  it('names the network it moves on, and the fee kept', () => {
    const deposit = operation({ venue: 'venue:arch', chain: base });
    expect(line(deposit, 5 * SECOND)).toBe('busy: 25 USDC to Arch: being confirmed on Base');
    const paid = withdrawal({ venue: 'venue:arch', chain: base, arrivedAt: iso(MINUTE) });
    expect(line(paid, MINUTE + SECOND)).toBe('done: 25 USDC from Arch arrived, less its fee of 0.1 USDC');
  });

  it('gives it the half hour Arch may take to tell of a payment', () => {
    const leaving = withdrawal({ venue: 'venue:arch', chain: base });
    expect(line(leaving, 24 * MINUTE)).toBe('busy: 25 USDC from Arch: on its way');
    expect(line(leaving, 31 * MINUTE)).toMatch(/^warn: .*longer than usual/);
  });

  it('says that a withdrawal without an answer is still open', () => {
    const silent = withdrawal({ venue: 'venue:arch', chain: base, status: 'sent' });
    expect(line(silent, SECOND)).toMatch(/^warn: Arch did not answer about the 25 USDC to withdraw/);
  });
});
