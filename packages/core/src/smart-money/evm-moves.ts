import { amount, formatUnits } from '../amount.ts';
import { compareDecimals, multiplyDecimals, valueOf } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import type { LedgerTransaction } from '../ledger/model.ts';

/**
 * Moves of a followed EVM wallet (ADR 0032): what a transaction bought, sold, sent or received,
 * without spam and dust. Each asset moved is one row; a swap is "sold X, bought Y".
 */

export type EvmMoveKind = 'swap' | 'send' | 'receive';

export interface EvmMove {
  readonly kind: EvmMoveKind;
  readonly asset: AssetId;
  /** Signed: positive entered the wallet, negative left it. */
  readonly quantity: DecimalString;
  readonly price: DecimalString | undefined;
  /** USD value of the quantity moved, positive; undefined when the asset has no price. */
  readonly value: DecimalString | undefined;
}

/** What is known of an asset when its moves are read. */
export interface MoveAsset {
  readonly decimals: number | undefined;
  readonly spam: boolean;
  readonly price: DecimalString | undefined;
}

/** A transaction counts when its largest priced movement is worth at least this much. */
export const MIN_MOVE_VALUE_USD = decimal('100');

const MOVE_KINDS = new Set<string>(['swap', 'send', 'receive']);

function absolute(value: DecimalString): DecimalString {
  return compareDecimals(value, decimal('0')) < 0 ? multiplyDecimals(value, decimal('-1')) : value;
}

/**
 * The moves of one transaction: only swaps, sends and receives that succeeded, without spam or
 * assets of unknown decimals, and only when something priced in it is worth MIN_MOVE_VALUE_USD
 * (an unpriced transfer is too often an airdropped scam to be shown).
 */
export function evmMoves(
  transaction: LedgerTransaction,
  assetOf: (asset: AssetId) => MoveAsset | undefined,
): EvmMove[] {
  if (transaction.status !== 'success' || !MOVE_KINDS.has(transaction.kind)) return [];
  const kind = transaction.kind as EvmMoveKind;
  const moves = transaction.movements.flatMap((movement): EvmMove[] => {
    const info = assetOf(movement.assetId);
    if (info === undefined || info.spam || info.decimals === undefined) return [];
    const quantity = amount(movement.delta, info.decimals);
    const value = info.price === undefined ? undefined : absolute(valueOf(quantity, info.price));
    return [{ kind, asset: movement.assetId, quantity: decimal(formatUnits(quantity)), price: info.price, value }];
  });
  const worthIt = moves.some((m) => m.value !== undefined && compareDecimals(m.value, MIN_MOVE_VALUE_USD) >= 0);
  return worthIt ? moves : [];
}
