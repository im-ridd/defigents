import { amount as amountOf, type Amount } from '../amount.ts';
import type { DecimalString } from '../decimal.ts';
import { addDecimals, compareDecimals, valueOf } from '../decimal-math.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import { notionalOf, type OrderSide } from './instrument.ts';

/**
 * Mandates (ADR 0042): every signature that opens risk must fall inside an active mandate, born from
 * a user action with the passkey. This is the engine's and the API's copy of the check; the signer
 * has its own, written again, and is the authority. Reducing risk needs no mandate.
 */

/**
 * A market a mandate allows, with the prices that bound its orders. Value is counted as limit price
 * × size, which bounds what a buy pays but not what a sell gives away: a sell that opens risk needs a
 * floor, or a low limit could sell at a loss to whoever waits on the other side.
 */
export interface MandateMarket {
  /** The market as an asset (`perpAssetId`). */
  readonly asset: AssetId;
  /** The venue's own id of the market, the one written in its actions (Hyperliquid: the asset index). */
  readonly venueRef: string;
  /** A buy may not pay more (null: not bounded here, the risk engine's band only). */
  readonly maxBuyPrice: DecimalString | null;
  /** A sell may not take less; required for sells that open risk. */
  readonly minSellPrice: DecimalString | null;
}

export interface OrderMandate {
  readonly kind: 'orders';
  readonly id: string;
  readonly venue: ChainId;
  readonly markets: readonly MandateMarket[];
  readonly sides: readonly OrderSide[];
  /** Largest value of one order and of all orders signed in it, in the quote currency. */
  readonly maxOrderNotional: DecimalString;
  readonly maxTotalNotional: DecimalString;
  readonly maxLeverage: number;
  /** Isolated margin unless set. */
  readonly crossMargin: boolean;
  /** A mandate for stops and take profits on a position: its orders must only reduce. */
  readonly reduceOnly: boolean;
  readonly expiresAt: Date;
}

/**
 * A mandate for swaps (Agents 3-8). The worst price is written as two integers, the least of `buy`
 * that `maxSell` must give, so the signer checks it without decimals or prices: a swap of part of
 * `maxSell` must give at least the same part of `minBuy`.
 */
export interface SwapMandate {
  readonly kind: 'swap';
  readonly id: string;
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Most of `sell` that may go out, in its base units, over all swaps of the mandate. */
  readonly maxSell: bigint;
  /** The least of `buy`, in its base units, that all of `maxSell` must give. */
  readonly minBuy: bigint;
  /** An exit (a stop or a take profit the user set): it passes while the wallet is paused. */
  readonly exit: boolean;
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

/** Whether the price is beyond the market's bound for that side; an opening sell needs a floor. */
function worse(market: MandateMarket, order: MandatedOrder): boolean {
  if (order.side === 'buy') {
    return market.maxBuyPrice !== null && compareDecimals(order.price, market.maxBuyPrice) > 0;
  }
  if (market.minSellPrice === null) return !order.reduceOnly;
  return compareDecimals(order.price, market.minSellPrice) < 0;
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
  const market = mandate.markets.find((m) => m.asset === order.market);
  if (!market) refusals.push('market');
  if (!mandate.sides.includes(order.side)) refusals.push('side');
  if (mandate.reduceOnly && !order.reduceOnly) refusals.push('reduce-only');
  const notional = notionalOf(order.size, order.price);
  if (compareDecimals(notional, mandate.maxOrderNotional) > 0) refusals.push('order-too-large');
  if (compareDecimals(addDecimals(used, notional), mandate.maxTotalNotional) > 0) refusals.push('total-exceeded');
  if (market && worse(market, order)) refusals.push('worse-price');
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
  if (swap.minBuy.raw * mandate.maxSell < mandate.minBuy * swap.sell.raw) refusals.push('worse-price');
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
