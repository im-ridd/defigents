import { compareDecimals, subtractDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { OwnSwapPurpose, OwnTransactionStatus } from './own-swap.ts';

/** A transaction of a swap through an address of ours, as far as its cost goes. Dollars, null until they are known. */
export interface OwnSwapSpending {
  readonly purpose: OwnSwapPurpose;
  readonly status: OwnTransactionStatus;
  /** What the network took. */
  readonly paidUsd: DecimalString | null;
  /** What it moved, for the gas sent to the address and for what comes back to the gas wallet. */
  readonly amountUsd: DecimalString | null;
}

/** What one swap cost, in dollars. */
export interface OwnSwapSpent {
  /** All that the networks took, whoever paid it. */
  readonly networkUsd: DecimalString;
  /** Gas sent to the address that its transactions did not use: it stays there, or opened an account on Solana. */
  readonly unusedUsd: DecimalString;
  /** What the deposit gave back to the gas wallet. */
  readonly backUsd: DecimalString;
  /** What the gas wallet gained or, below zero, lost. */
  readonly walletUsd: DecimalString;
  /** Everything is over, and every figure is known. */
  readonly complete: boolean;
}

const NOTHING = decimal('0');
const reachedChain = ({ status }: OwnSwapSpending): boolean => status === 'confirmed' || status === 'failed';
const ofGasWallet = ({ purpose }: OwnSwapSpending): boolean => purpose === 'gas' || purpose === 'fund';
const paid = (all: readonly OwnSwapSpending[]): DecimalString => sumDecimals(all.map((t) => t.paidUsd ?? NOTHING));

export function ownSwapSpent(transactions: readonly OwnSwapSpending[]): OwnSwapSpent {
  const real = transactions.filter(reachedChain);
  const moved = (purpose: OwnSwapPurpose): readonly OwnSwapSpending[] =>
    real.filter((t) => t.purpose === purpose && t.status === 'confirmed');
  const worth = (purpose: OwnSwapPurpose): DecimalString =>
    sumDecimals(moved(purpose).map((t) => t.amountUsd ?? NOTHING));
  const gasSent = worth('gas');
  const left = subtractDecimals(gasSent, paid(real.filter((t) => !ofGasWallet(t))));
  const backUsd = worth('fee');
  const spent = sumDecimals([gasSent, paid(real.filter(ofGasWallet))]);
  return {
    networkUsd: paid(real),
    unusedUsd: compareDecimals(left, NOTHING) > 0 ? left : NOTHING,
    backUsd,
    walletUsd: subtractDecimals(backUsd, spent),
    complete:
      transactions.every((t) => t.status !== 'pending') &&
      real.every((t) => t.paidUsd !== null) &&
      [...moved('gas'), ...moved('fee')].every((t) => t.amountUsd !== null),
  };
}

/** Several swaps together. */
export const sumOwnSwapSpent = (costs: readonly OwnSwapSpent[]): OwnSwapSpent => ({
  networkUsd: sumDecimals(costs.map((c) => c.networkUsd)),
  unusedUsd: sumDecimals(costs.map((c) => c.unusedUsd)),
  backUsd: sumDecimals(costs.map((c) => c.backUsd)),
  walletUsd: sumDecimals(costs.map((c) => c.walletUsd)),
  complete: costs.every((c) => c.complete),
});
