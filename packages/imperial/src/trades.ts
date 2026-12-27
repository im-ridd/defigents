import {
  compareDecimals,
  decimal,
  divideDecimals,
  negateDecimal,
  roundDecimal,
  type DecimalString,
  type FillKind,
  type OrderSide,
  type VenueFillRecord,
} from '@defigents/core';
import type { RawAction, RawPosition, RawTrade } from './api.ts';
import { marketOf } from './markets.ts';

/** An account's trades on Imperial: what was done to each of its positions, each step a fill. */

const ZERO = decimal('0');
/** Steps that move coins; adding or taking off margin does not. */
const INCREASE = 'increase';
const LIQUIDATION = 'liquidat';
const DELEVERAGE = /deleverag|^adl/u;

function kindOf(actionType: string): FillKind | undefined {
  if (actionType === INCREASE || actionType === 'decrease') return 'trade';
  if (actionType.includes(LIQUIDATION)) return 'liquidation';
  return DELEVERAGE.test(actionType) ? 'adl' : undefined;
}

/** The side of the order that opens (or adds to) a position, or that takes it off. */
export function sideOf(position: 'long' | 'short', increases: boolean): OrderSide {
  return (position === 'long') === increases ? 'buy' : 'sell';
}

/** What a close made, before fees: a loss comes as a plain amount next to `hasProfit: false`. */
function closedPnlOf({ pnlRealized, hasProfit }: RawAction): DecimalString {
  const pnl = pnlRealized ?? ZERO;
  return hasProfit === false && compareDecimals(pnl, ZERO) > 0 ? negateDecimal(pnl) : pnl;
}

function fillOf(trade: RawTrade, action: RawAction): VenueFillRecord[] {
  const kind = kindOf(action.actionType);
  const { sizeDeltaTokens: size, entryPrice: price, tx1Signature: signature, tx1Timestamp: at } = action;
  if (kind === undefined || action.status !== 'completed') return [];
  if (size === null || price === null || signature === null || at === null) return [];
  if (compareDecimals(size, ZERO) <= 0 || compareDecimals(price, ZERO) <= 0) return [];
  return [
    {
      id: action.id,
      market: marketOf(trade.asset),
      side: sideOf(trade.side, action.actionType === INCREASE),
      size,
      price,
      fee: action.platformFee ?? ZERO,
      at: new Date(at * 1000),
      orderId: undefined,
      // An order that rested goes by its address; one at market by the transaction that did it.
      venueOrderId: action.orderPda ?? signature,
      kind,
      closedPnl: closedPnlOf(action),
    },
  ];
}

/** Every fill of these positions, oldest first. */
export function fillsOf(trades: readonly RawTrade[]): VenueFillRecord[] {
  return trades
    .flatMap((trade) => trade.actions.flatMap((action) => fillOf(trade, action)))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Those of orders at market alone: a stop that fires at the same moment is told apart by its address. */
export function fillsAtMarket(trades: readonly RawTrade[]): VenueFillRecord[] {
  const own = trades.map((trade) => ({ ...trade, actions: trade.actions.filter((a) => !a.orderPda) }));
  return fillsOf(own).filter((f) => f.kind === 'trade');
}

/** The coins of a position, that Imperial gives as its value at the entry price. */
export function coinsOf(
  { sizeUsd, entryPrice }: Pick<RawPosition, 'sizeUsd' | 'entryPrice'>,
  sizeDecimals: number,
): DecimalString {
  return roundDecimal(divideDecimals(sizeUsd, entryPrice, sizeDecimals + 6) ?? ZERO, sizeDecimals);
}
