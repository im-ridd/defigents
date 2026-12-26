import {
  addDecimals,
  compareDecimals,
  decimal,
  decimalFromNumber,
  HYPERLIQUID,
  multiplyDecimals,
  PACIFICA,
  roundDecimal,
  subtractDecimals,
  type ChainId,
  type DecimalString,
  type OrderSide,
} from '@defigents/core';
import { z } from 'zod';
import type { BacktestCandle } from './history.ts';

/**
 * What a fill costs in a backtest (ADR 0042, ADR 0044): the venue's fee, and a slippage that grows
 * with the quantity against the candle's volume. The bots send market orders and triggered stops
 * and take profits, so every fill takes liquidity and pays the taker fee.
 */

const rateSchema = z
  .string()
  .regex(/^0(\.\d+)?$/, 'Write a fee as a rate below 1, e.g. "0.00045" for 0.045%')
  .transform((value) => decimal(value));

export const costModelSchema = z.strictObject({
  /** Fee of an order that takes liquidity, as a rate of its value. */
  takerFee: rateSchema,
  /** Fee of a resting order that adds liquidity: kept with the run, unused until bots place limits. */
  makerFee: rateSchema,
  /** Paid on every fill: about half the spread, in basis points. */
  spreadBps: z.number().min(0).max(100),
  /**
   * Square-root impact: this × the candle's range × √(quantity ÷ the candle's volume), in basis
   * points of the price. 1 is the usual rule of thumb.
   */
  impact: z.number().min(0).max(10),
  /** Paid on top by a stop: it fills while the price runs against the position. */
  stopBps: z.number().min(0).max(500),
});

export type CostModel = z.output<typeof costModelSchema>;

/**
 * Hyperliquid's base tier for perps (no volume, no staking discount): 0.045% taker, 0.015% maker.
 * The spread and the stops' slippage are prudent guesses for BTC and ETH.
 */
export const HYPERLIQUID_BASE_COSTS: CostModel = {
  takerFee: decimal('0.00045'),
  makerFee: decimal('0.00015'),
  spreadBps: 2,
  impact: 1,
  stopBps: 3,
};

/**
 * Pacifica's base tier for perps: 0.04% taker, 0.015% maker. The candles that set the slippage are
 * Hyperliquid's, where the bots decide (ADR 0054), and Pacifica trades five to eleven times less (BTC,
 * ETH and SOL, 2026-12-26): the impact is four times as much, which covers sixteen times less. Half
 * its spread was under one basis point, an order of 5,000 USDC about one; the stops pay a little more.
 */
export const PACIFICA_BASE_COSTS: CostModel = {
  takerFee: decimal('0.0004'),
  makerFee: decimal('0.00015'),
  spreadBps: 2,
  impact: 4,
  stopBps: 5,
};

const VENUE_COSTS: ReadonlyMap<ChainId, CostModel> = new Map([
  [HYPERLIQUID, HYPERLIQUID_BASE_COSTS],
  [PACIFICA, PACIFICA_BASE_COSTS],
]);

/** What a paper bot's fill costs on a venue; undefined where bots do not trade. */
export function venueCosts(venue: ChainId): CostModel | undefined {
  return VENUE_COSTS.get(venue);
}

/** Places kept on simulated prices and amounts: well below a cent, and bounded. */
export const PLACES = 8;

const BPS_PLACES = 4;

/**
 * The slippage of a fill of `quantity` coins within `candle`, in basis points: the spread, the
 * impact (the candle's range stands for its volatility), and the stop's extra.
 */
export function slippageBps(costs: CostModel, candle: BacktestCandle, quantity: DecimalString, stop: boolean): number {
  const volume = Number(candle.volume);
  const participation = volume > 0 ? Math.min(1, Number(quantity) / volume) : 1;
  const open = Number(candle.open);
  const rangeBps = open > 0 ? ((Number(candle.high) - Number(candle.low)) / open) * 10_000 : 0;
  const impact = costs.impact * rangeBps * Math.sqrt(participation);
  const total = costs.spreadBps + impact + (stop ? costs.stopBps : 0);
  return Math.round(total * 10 ** BPS_PLACES) / 10 ** BPS_PLACES;
}

/** The price a `side` order fills at, `bps` worse than `reference`. */
export function fillPrice(reference: DecimalString, side: OrderSide, bps: number): DecimalString {
  const shift = multiplyDecimals(reference, multiplyDecimals(decimalFromNumber(bps), decimal('0.0001')));
  const price = side === 'buy' ? addDecimals(reference, shift) : subtractDecimals(reference, shift);
  return roundDecimal(price, PLACES);
}

/** Whether a fill at `price` respects an order's worst price. */
export function withinWorst(price: DecimalString, worst: DecimalString, side: OrderSide): boolean {
  const order = compareDecimals(price, worst);
  return side === 'buy' ? order <= 0 : order >= 0;
}

/** The taker fee of a fill. */
export function takerFee(costs: CostModel, size: DecimalString, price: DecimalString): DecimalString {
  return roundDecimal(multiplyDecimals(multiplyDecimals(size, price), costs.takerFee), PLACES);
}
