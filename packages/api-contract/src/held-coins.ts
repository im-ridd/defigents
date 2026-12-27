import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { fundingTrialEvent, fundingTrialStatus } from './funding-trials.ts';
import { decimalString } from './portfolio.ts';

/**
 * What the simulated trials that hold many coins show alike, whatever chose the coins (ADR 0048, 0059).
 * Amounts are exact decimals in USDC, shares plain numbers (0.12 = 12%).
 */

const count = z.number().int().nonnegative();

export const heldSide = z.enum(['long', 'short']);
export type HeldSide = z.infer<typeof heldSide>;

export const heldCoinsSummary = z.object({
  id: uuid,
  status: fundingTrialStatus,
  createdAt: isoDate,
  steppedAt: isoDate.nullable(),
  stoppedAt: isoDate.nullable(),
  capital: decimalString,
  /** The money now with the open positions at the venue's prices; the capital before the first step. */
  equity: decimalString,
  result: decimalString,
  /** Since when it trades; null until its first review with orders. */
  tradingSince: isoDate.nullable(),
  /** What made the result with the prices: the funding received minus paid, over the whole trial... */
  funding: decimalString,
  /** ...the fees, and how much worse than the middle of the books the orders were filled. */
  fees: decimalString,
  crossing: decimalString,
  /** USD traded, and positions closed by their stop. */
  traded: decimalString,
  stops: count,
  /** Positions held now on each side. */
  long: count,
  short: count,
  /** How far the money is under the most it was: now, and at its worst. */
  fall: z.number(),
  deepest: z.number(),
});
export type HeldCoinsSummary = z.infer<typeof heldCoinsSummary>;

export const heldPosition = z.object({
  coin: z.string(),
  side: heldSide,
  size: decimalString,
  /** USD at the venue's price now. */
  value: decimalString,
  entry: decimalString,
  mark: decimalString,
  /** The price that closes it. */
  stop: decimalString,
  openedAt: isoDate,
  price: decimalString,
  funding: decimalString,
  fees: decimalString,
  net: decimalString,
});
export type HeldPositionView = z.infer<typeof heldPosition>;

/** What the page of one shows besides its summary. */
export const heldCoinsPage = z.object({
  /** The longs first, then the biggest. */
  positions: z.array(heldPosition),
  /** Hours of funding paid at the rate of the moment, because their own could not be read. */
  estimatedHours: count,
  /** The money over time: hour by hour at first, then one hour out of a few. */
  curve: z.array(z.object({ at: isoDate, equity: decimalString })),
  /** The newest first. */
  events: z.array(fundingTrialEvent),
});
