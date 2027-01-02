import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { ownSwapSpent as spentOf, sumOwnSwapSpent, type OwnSwapSpending, type OwnSwapSpent } from './own-swap-spent.ts';

const t = (
  purpose: OwnSwapSpending['purpose'],
  paidUsd: string | null,
  amountUsd: string | null = null,
  status: OwnSwapSpending['status'] = 'confirmed',
): OwnSwapSpending => ({
  purpose,
  status,
  paidUsd: paidUsd === null ? null : decimal(paidUsd),
  amountUsd: amountUsd === null ? null : decimal(amountUsd),
});

/** Without a fee of ours, unless a test says so. */
const ownSwapSpent = (all: readonly OwnSwapSpending[], kept = { gas: 1n, fee: 0n }): OwnSwapSpent =>
  spentOf(all, { ...kept, feeApart: false });

describe('what a swap through an address of ours cost', () => {
  it('counts our fee apart: it must not hide what the gas wallet loses', () => {
    const transactions = [t('gas', '0.01', '0.3'), t('swap', '0.15'), t('fee', '0.03', '0.4')];
    expect(ownSwapSpent(transactions, { gas: 3n, fee: 1n })).toMatchObject({
      backUsd: '0.3',
      walletUsd: '-0.01',
      feeUsd: '0.1',
    });
    // A deposit in the network's own coin pays for itself: all that comes is the fee.
    expect(ownSwapSpent([t('fee', '0.01', '0.05')], { gas: 0n, fee: 9n })).toMatchObject({
      backUsd: '0',
      walletUsd: '0',
      feeUsd: '0.05',
    });
  });

  it('tells the fee from the gas that comes back on its own', () => {
    const transactions = [
      t('gas', '0.01', '0.3'),
      t('swap', '0.15'),
      t('repay', '0.03', '0.35'),
      t('fee', '0.03', '0.1'),
    ];
    const apart = { gas: 3n, fee: 1n, feeApart: true };
    expect(spentOf(transactions, apart)).toEqual({
      networkUsd: '0.22',
      unusedUsd: '0.09',
      backUsd: '0.35',
      walletUsd: '0.04',
      feeUsd: '0.1',
      complete: true,
    });
    expect(spentOf([t('repay', '0.03')], apart).complete).toBe(false);
  });

  it('counts the gas sent and its fee against what came back', () => {
    const token = [t('gas', '0.01', '0.3'), t('approve', '0.02'), t('swap', '0.15'), t('fee', '0.03', '0.35')];
    expect(ownSwapSpent(token)).toEqual({
      networkUsd: '0.21',
      // 0.30 sent, 0.20 used by the approval, the swap and our part.
      unusedUsd: '0.1',
      backUsd: '0.35',
      walletUsd: '0.04',
      feeUsd: '0',
      complete: true,
    });
  });

  it('counts the gas taken back', () => {
    const swept = [t('gas', '0.01', '0.3'), t('swap', '0.15'), t('fee', '0.03', '0.2'), t('sweep', '0.01', '0.1')];
    expect(ownSwapSpent(swept)).toEqual({
      networkUsd: '0.2',
      unusedUsd: '0.01',
      backUsd: '0.3',
      walletUsd: '-0.01',
      feeUsd: '0',
      complete: true,
    });
    expect(ownSwapSpent([t('sweep', '0.01')]).complete).toBe(false);
  });

  it('counts the account opened for the deposit, whose rent comes back at the end', () => {
    const opened = [t('account', '0.001', '0.046'), t('gas', '0.001', '0.1'), t('swap', '0.002')];
    const closed = [...opened, t('sweep', '0.001', '0.143')];
    expect(ownSwapSpent(closed)).toEqual({
      networkUsd: '0.005',
      unusedUsd: '0',
      backUsd: '0.143',
      walletUsd: '-0.005',
      feeUsd: '0',
      complete: true,
    });
    expect(ownSwapSpent(opened).unusedUsd).toBe('0.144');
    expect(ownSwapSpent([t('account', '0.001')]).complete).toBe(false);
  });

  it('takes nothing from the gas wallet when the deposit pays for itself', () => {
    expect(ownSwapSpent([t('swap', '0.15')])).toMatchObject({ networkUsd: '0.15', walletUsd: '0', unusedUsd: '0' });
  });

  it('counts what failed, not what never reached the chain', () => {
    const tried = [t('swap', '0.1', null, 'failed'), t('swap', null, null, 'dropped'), t('refund', '0.05')];
    expect(ownSwapSpent(tried)).toMatchObject({ networkUsd: '0.15', complete: true });
    // Gas that did not arrive is still in the wallet, less what trying cost.
    expect(ownSwapSpent([t('gas', '0.01', '0.3', 'failed')])).toMatchObject({ walletUsd: '-0.01', unusedUsd: '0' });
  });

  it('says when something is still to be known', () => {
    expect(ownSwapSpent([t('swap', null, null, 'pending')]).complete).toBe(false);
    expect(ownSwapSpent([t('swap', null)]).complete).toBe(false);
    expect(ownSwapSpent([t('fee', '0.01')]).complete).toBe(false);
  });

  it('adds several swaps up', () => {
    const [one, other] = [ownSwapSpent([t('swap', '0.15')]), ownSwapSpent([t('gas', '0.01', '0.3')])];
    expect(sumOwnSwapSpent([one, other])).toEqual({
      networkUsd: '0.16',
      unusedUsd: '0.3',
      backUsd: '0',
      walletUsd: '-0.31',
      feeUsd: '0',
      complete: true,
    });
    expect(sumOwnSwapSpent([])).toMatchObject({ networkUsd: '0', complete: true });
  });
});
