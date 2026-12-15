import { amount as amountOf, formatUnits, type Amount } from '../amount.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import { addDecimals, compareDecimals, valueOf } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import { notionalOf, type OrderSide } from './instrument.ts';

/**
 * Mandates (ADR 0042): every signature that opens risk must fall inside an active mandate, born from
 * a user action with the passkey. This is the engine's and the API's copy of the check; the signer
 * has its own, written again, and is the authority. Reducing risk needs no mandate.
 */

export interface OrderMandate {
  readonly kind: 'orders';
  readonly id: string;
  readonly venue: ChainId;
  /** Markets allowed, as assets (`perpAssetId`). */
  readonly markets: readonly AssetId[];
  readonly sides: readonly OrderSide[];
  /** Largest value of one order and of all orders signed in it, in the quote currency. */
  readonly maxOrderNotional: DecimalString;
  readonly maxTotalNotional: DecimalString;
  /** A buy may not pay more, a sell may not take less (null: the risk engine's band only). */
  readonly worstPrice: DecimalString | null;
  readonly maxLeverage: number;
  /** A mandate for stops and take profits on a position: its orders must only reduce. */
  readonly reduceOnly: boolean;
  readonly expiresAt: Date;
}

export interface SwapMandate {
  readonly kind: 'swap';
  readonly id: string;
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Most of `sell` that may go out, in its base units, over all swaps of the mandate. */
  readonly maxSell: bigint;
  /** Worst price accepted: units of `buy` per unit of `sell`, in whole coins. */
  readonly worstPrice: DecimalString;
  readonly expiresAt: Date;
}

export type Mandate = OrderMandate | SwapMandate;

/** An order as the signer sees it in the action. */
export interface MandatedOrder {
  readonly venue: ChainId;
  readonly market: AssetId;
  readonly side: OrderSide;
  readonly size: DecimalString;
  /** The limit price written in the order (for market orders, the worst price). */
  readonly price: DecimalString;
  readonly reduceOnly: boolean;
}

export interface MandatedSwap {
  readonly chain: ChainId;
  readonly sell: Amount;
  readonly sellAsset: AssetId;
  readonly buyAsset: AssetId;
  /** The least the swap may give, as the transaction writes it. */
  readonly minBuy: Amount;
}

export type MandateRefusal =
  | 'no-mandate'
  | 'expired'
  | 'wrong-venue'
  | 'market'
  | 'side'
  | 'reduce-only'
  | 'order-too-large'
  | 'total-exceeded'
  | 'worse-price'
  | 'leverage';

/** Reducing risk is always allowed: cancels and reduce-only orders need no mandate. */
export function needsMandate(order: Pick<MandatedOrder, 'reduceOnly'>): boolean {
  return !order.reduceOnly;
}

function worse(side: OrderSide, price: DecimalString, worst: DecimalString): boolean {
  const order = compareDecimals(price, worst);
  return side === 'buy' ? order > 0 : order < 0;
}

/**
 * Why the order falls outside the mandate; empty when it fits. `used` is the value already signed in
 * it, `leverage` the leverage the account would run at (null when the order does not change it).
 */
export function orderMandateRefusals(
  mandate: OrderMandate,
  order: MandatedOrder,
  used: DecimalString,
  leverage: number | null,
  now: Date,
): readonly MandateRefusal[] {
  const refusals: MandateRefusal[] = [];
  if (now.getTime() >= mandate.expiresAt.getTime()) refusals.push('expired');
  if (order.venue !== mandate.venue) refusals.push('wrong-venue');
  if (!mandate.markets.includes(order.market)) refusals.push('market');
  if (!mandate.sides.includes(order.side)) refusals.push('side');
  if (mandate.reduceOnly && !order.reduceOnly) refusals.push('reduce-only');
  const notional = notionalOf(order.size, order.price);
  if (compareDecimals(notional, mandate.maxOrderNotional) > 0) refusals.push('order-too-large');
  if (compareDecimals(addDecimals(used, notional), mandate.maxTotalNotional) > 0) refusals.push('total-exceeded');
  if (mandate.worstPrice !== null && worse(order.side, order.price, mandate.worstPrice)) refusals.push('worse-price');
  if (leverage !== null && leverage > mandate.maxLeverage) refusals.push('leverage');
  return refusals;
}

/** Why the swap falls outside the mandate; `used` is what of `sell` already went out in it. */
export function swapMandateRefusals(
  mandate: SwapMandate,
  swap: MandatedSwap,
  used: bigint,
  now: Date,
): readonly MandateRefusal[] {
  const refusals: MandateRefusal[] = [];
  if (now.getTime() >= mandate.expiresAt.getTime()) refusals.push('expired');
  if (swap.chain !== mandate.chain) refusals.push('wrong-venue');
  if (swap.sellAsset !== mandate.sell || swap.buyAsset !== mandate.buy) refusals.push('market');
  if (used + swap.sell.raw > mandate.maxSell) refusals.push('total-exceeded');
  if (compareDecimals(decimal(formatUnits(swap.minBuy)), valueOf(swap.sell, mandate.worstPrice)) < 0) {
    refusals.push('worse-price');
  }
  return refusals;
}

/** The least a swap of `sell` may give under the mandate's worst price, rounded up to `buyDecimals`. */
export function minimumBuy(sell: Amount, worstPrice: DecimalString, buyDecimals: number): Amount {
  const value = valueOf(sell, worstPrice);
  const [whole = '0', fraction = ''] = value.split('.');
  const kept = fraction.slice(0, buyDecimals).padEnd(buyDecimals, '0');
  const raw = BigInt(whole + kept);
  const cut = fraction.length > buyDecimals && /[1-9]/.test(fraction.slice(buyDecimals));
  return amountOf(cut ? raw + 1n : raw, buyDecimals);
}
