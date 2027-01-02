import { compareDecimals, divideDecimals, multiplyDecimals, subtractDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { OwnSwapPurpose, OwnTransactionStatus } from './own-swap.ts';

/** A transaction of a swap through an address of ours, as far as its cost goes. Dollars, null until they are known. */
export interface OwnSwapSpending {
  readonly purpose: OwnSwapPurpose;
  readonly status: OwnTransactionStatus;
  /** What the network took. */
  readonly paidUsd: DecimalString | null;
  /** What it moved, for the gas sent to the address and for what comes back to the gas wallet from there. */
  readonly amountUsd: DecimalString | null;
}

/** What one swap cost, in dollars. */
export interface OwnSwapSpent {
  /** All that the networks took, whoever paid it. */
  readonly networkUsd: DecimalString;
  /** Gas sent to the address, neither used nor taken back: it stays there, or opened the recipient's account. */
  readonly unusedUsd: DecimalString;
  /** What came back to the gas wallet of what it had spent: from the deposit, and the gas that was left. */
  readonly backUsd: DecimalString;
  /** What the gas wallet gained or, below zero, lost. Our fee is left out: it would hide that we spend too much. */
  readonly walletUsd: DecimalString;
  /** Our fee, wherever it goes. */
  readonly feeUsd: DecimalString;
  /** Everything is over, and every figure is known. */
  readonly complete: boolean;
}

const NOTHING = decimal('0');
const reachedChain = ({ status }: OwnSwapSpending): boolean => status === 'confirmed' || status === 'failed';
const ofGasWallet = ({ purpose }: OwnSwapSpending): boolean =>
  purpose === 'gas' || purpose === 'fund' || purpose === 'account';
/** Those whose amount counts too, and not only their cost. */
const VALUED: ReadonlySet<OwnSwapPurpose> = new Set(['gas', 'account', 'fee', 'repay', 'sweep']);
const paid = (all: readonly OwnSwapSpending[]): DecimalString => sumDecimals(all.map((t) => t.paidUsd ?? NOTHING));

/** What was agreed to come to us, in base units of the coin sent. */
export interface OwnSwapKept {
  readonly gas: bigint;
  readonly fee: bigint;
  /** Each in a transaction of its own; otherwise both leave in the one of the fee. */
  readonly feeApart: boolean;
}

const SHARE_DECIMALS = 18;

const ALL = decimal('1');

/** How much of the transaction of the fee is our fee. */
function feeShare({ gas, fee, feeApart }: OwnSwapKept): DecimalString {
  if (fee === 0n) return NOTHING;
  if (feeApart) return ALL;
  return divideDecimals(decimal(fee.toString()), decimal((gas + fee).toString()), SHARE_DECIMALS) ?? NOTHING;
}

export function ownSwapSpent(transactions: readonly OwnSwapSpending[], kept: OwnSwapKept): OwnSwapSpent {
  const real = transactions.filter(reachedChain);
  const moved = (purpose: OwnSwapPurpose): readonly OwnSwapSpending[] =>
    real.filter((t) => t.purpose === purpose && t.status === 'confirmed');
  const worth = (purpose: OwnSwapPurpose): DecimalString =>
    sumDecimals(moved(purpose).map((t) => t.amountUsd ?? NOTHING));
  // The rent of the account of the deposit comes back with the gas that was left.
  const gasSent = sumDecimals([worth('gas'), worth('account')]);
  const swept = worth('sweep');
  const used = sumDecimals([paid(real.filter((t) => !ofGasWallet(t))), swept]);
  const left = subtractDecimals(gasSent, used);
  const ours = worth('fee');
  const feeUsd = multiplyDecimals(ours, feeShare(kept));
  const backUsd = subtractDecimals(sumDecimals([ours, worth('repay'), swept]), feeUsd);
  const spent = sumDecimals([gasSent, paid(real.filter(ofGasWallet))]);
  return {
    networkUsd: paid(real),
    unusedUsd: compareDecimals(left, NOTHING) > 0 ? left : NOTHING,
    backUsd,
    walletUsd: subtractDecimals(backUsd, spent),
    feeUsd,
    complete:
      transactions.every((t) => t.status !== 'pending') &&
      real.every((t) => t.paidUsd !== null) &&
      real.every((t) => t.status === 'failed' || t.amountUsd !== null || !VALUED.has(t.purpose)),
  };
}

/** Several swaps together. */
export const sumOwnSwapSpent = (costs: readonly OwnSwapSpent[]): OwnSwapSpent => ({
  networkUsd: sumDecimals(costs.map((c) => c.networkUsd)),
  unusedUsd: sumDecimals(costs.map((c) => c.unusedUsd)),
  backUsd: sumDecimals(costs.map((c) => c.backUsd)),
  walletUsd: sumDecimals(costs.map((c) => c.walletUsd)),
  feeUsd: sumDecimals(costs.map((c) => c.feeUsd)),
  complete: costs.every((c) => c.complete),
});
