import { describe, expect, it } from 'vitest';
import { DEPOSIT_SWAP_COINS } from './coins.ts';
import { ownSwapProgress, type OwnSwapNow } from './own-swap-progress.ts';
import { OWN_SWAP_SOLANA, type OwnSwap, type OwnTransaction } from './own-swap.ts';
import { WAITING, type DepositSwapProgress } from './progress.ts';

const { usdcArbitrum, ethArbitrum, usdcSolana, sol } = DEPOSIT_SWAP_COINS;
const AT = new Date(Date.UTC(2026, 11, 30));
const NOW: OwnSwapNow = { stage: 'received', trouble: null, held: undefined, delivered: null };

const swapOf = (transactions: readonly OwnTransaction[] = [], over: Partial<OwnSwap> = {}): OwnSwap => ({
  chain: 'eip155:42161' as OwnSwap['chain'],
  sell: usdcArbitrum.asset,
  buy: ethArbitrum.asset,
  sellAmount: 30n,
  keeps: null,
  repays: 0n,
  fromGasWallet: false,
  expiresAt: AT,
  watchUntil: AT,
  seenAt: AT,
  missedAt: null,
  ignored: 0n,
  transactions,
  ...over,
});
const sent = (over: Partial<OwnTransaction>): OwnTransaction => ({
  purpose: 'swap',
  status: 'confirmed',
  amount: 30n,
  fee: 0n,
  before: null,
  hash: '0x1',
  sentAt: AT,
  endedAt: AT,
  ...over,
});
const known = (over: Partial<DepositSwapProgress>): DepositSwapProgress => ({ ...WAITING, ...over });

describe('where a swap of ours stands', () => {
  it('counts what arrived until it is touched', () => {
    expect(ownSwapProgress(swapOf(), WAITING, { ...NOW, held: 20n })).toMatchObject({
      stage: 'received',
      received: 20n,
    });
    expect(ownSwapProgress(swapOf(), known({ received: 20n }), { ...NOW, held: 30n }).received).toBe(30n);
    expect(ownSwapProgress(swapOf([sent({})]), known({ received: 30n }), { ...NOW, held: 1n }).received).toBe(30n);
    expect(ownSwapProgress(swapOf(), WAITING, { ...NOW, stage: 'waiting', held: 0n }).received).toBeNull();
  });

  it('tells what reached the recipient: read on their balance, or sent to them in a second step', () => {
    const now = { ...NOW, stage: 'delivered', delivered: 7n } as const;
    expect(ownSwapProgress(swapOf([sent({})]), WAITING, now)).toMatchObject({ delivered: 7n, payoutTx: '0x1' });
    // Read once: a later look that does not read it leaves it.
    const later = ownSwapProgress(swapOf([sent({})]), known({ stage: 'delivered', delivered: 7n }), {
      ...now,
      delivered: null,
    });
    expect(later.delivered).toBe(7n);
    const solana = { chain: OWN_SWAP_SOLANA as OwnSwap['chain'], sell: usdcSolana.asset, buy: sol.asset };
    const one = [sent({ hash: 'swap' })];
    expect(ownSwapProgress(swapOf(one, solana), WAITING, NOW)).toMatchObject({ delivered: null, payoutTx: null });
    const two = [...one, sent({ purpose: 'deliver', amount: 9n, hash: 'deliver' })];
    expect(ownSwapProgress(swapOf(two, solana), WAITING, NOW)).toMatchObject({ delivered: 9n, payoutTx: 'deliver' });
  });

  it('adds up what went back, and only what did', () => {
    const refund = (status: OwnTransaction['status'], amount: bigint, hash: string) =>
      sent({ purpose: 'refund', status, amount, hash, endedAt: status === 'pending' ? null : AT });
    const swap = swapOf([refund('failed', 30n, 'a'), refund('confirmed', 30n, 'b'), refund('confirmed', 5n, 'c')]);
    const now = { ...NOW, stage: 'refunded' } as const;
    expect(ownSwapProgress(swap, known({ trouble: 'too-late' }), now)).toMatchObject({
      refunded: 35n,
      refundTx: 'c',
      trouble: 'too-late',
    });
    expect(ownSwapProgress(swapOf([refund('pending', 30n, 'a')]), WAITING, now)).toMatchObject({ refunded: null });
  });

  it('never goes back from an end, except for a deposit that came when nobody expected it', () => {
    const next = (from: DepositSwapProgress['stage'], to: DepositSwapProgress['stage']) =>
      ownSwapProgress(swapOf(), known({ stage: from }), { ...NOW, stage: to }).stage;
    expect(next('delivered', 'refunding')).toBe('delivered');
    expect(next('refunded', 'refunding')).toBe('refunded');
    expect(next('received', 'waiting')).toBe('received');
    expect(next('expired', 'refunding')).toBe('refunding');
    expect(next('failed', 'received')).toBe('received');
  });
});
