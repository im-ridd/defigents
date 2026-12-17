import {
  addDecimals,
  compareDecimals,
  decimal,
  multiplyDecimals,
  notionalOf,
  subtractDecimals,
  type DecimalString,
  type Instrument,
  type OrderIntent,
  type OrderMandate,
  type OrderSide,
} from '@defigents/core';
import type { BotParams } from '../definition/params.ts';
import type { StrategyDefinition } from '../definition/schema.ts';

/**
 * A live bot's mandate (ADR 0044, Agents 4 choice 5): an `orders` mandate like the manual ones,
 * written with the passkey when the bot starts or is renewed, so the signer needs nothing new. It
 * covers the bot's market within a price band around the price at the start, the sides its entries
 * may take, its leverage, one order up to the budget times the leverage and all of them up to 30
 * such turns, for 30 days. Exits only reduce: they need no mandate and always pass.
 */

export const BOT_MANDATE = {
  /** Highest buy and lowest sell, around the price at the start: ±50%. */
  bandBps: 5000,
  /** All orders together: this many times the largest one (a month of trading). */
  turns: 30,
  days: 30,
  /** The user is told to renew this long before the end. */
  noticeDays: 7,
} as const;

const DAY_MS = 86_400_000;
const BPS = decimal('0.0001');
const ONE = decimal('1');

export interface BotMandateInput {
  readonly id: string;
  readonly instrument: Instrument;
  /** The market's price now. */
  readonly mark: DecimalString;
  readonly params: BotParams;
  /** The leverage the bot trades at (its risk level's, within the market's). */
  readonly leverage: number;
  readonly now: Date;
}

/** The leverage a bot trades at: its risk level's, within the market's. */
export function botLeverage(definition: StrategyDefinition, params: BotParams, instrument: Instrument): number {
  return Math.min(definition.params.risk.levels[params.risk].leverage, instrument.maxLeverage);
}

/** The sides the bot's entries take: buy for long, sell for short. */
export function entrySides(params: BotParams): OrderSide[] {
  if (params.sides === 'long') return ['buy'];
  if (params.sides === 'short') return ['sell'];
  return ['buy', 'sell'];
}

export function botMandate(input: BotMandateInput): OrderMandate {
  const { instrument, mark, params, leverage } = input;
  const sides = entrySides(params);
  const band = multiplyDecimals(decimal(String(BOT_MANDATE.bandBps)), BPS);
  const largest = multiplyDecimals(params.budget, decimal(String(leverage)));
  return {
    kind: 'orders',
    id: input.id,
    venue: instrument.venue,
    markets: [
      {
        asset: instrument.market,
        venueRef: instrument.venueRef,
        maxBuyPrice: sides.includes('buy') ? multiplyDecimals(mark, addDecimals(ONE, band)) : null,
        minSellPrice: sides.includes('sell') ? multiplyDecimals(mark, subtractDecimals(ONE, band)) : null,
      },
    ],
    sides,
    maxOrderNotional: largest,
    maxTotalNotional: multiplyDecimals(largest, decimal(String(BOT_MANDATE.turns))),
    maxLeverage: leverage,
    crossMargin: false,
    reduceOnly: false,
    expiresAt: new Date(input.now.getTime() + BOT_MANDATE.days * DAY_MS),
  };
}

/** The most an order may pay or the least it may take: its limit, or its worst price at market. */
export function orderBound(intent: OrderIntent): DecimalString | null {
  const { type } = intent;
  if (type.kind === 'limit') return type.price;
  if (type.kind === 'market' || type.kind === 'trigger') return type.worstPrice;
  return null;
}

/** An order's value as the signer counts it: its bound times its size. */
export function mandateNotional(intent: OrderIntent): DecimalString {
  const bound = orderBound(intent);
  return bound === null ? decimal('0') : notionalOf(intent.size, bound);
}

export interface MandateUse {
  readonly mandate: OrderMandate;
  /** What the opening orders signed in it are worth so far. */
  readonly used: DecimalString;
}

/** Why the mandate cannot cover this entry, in words; null when it can. */
export function mandateRefusal(use: MandateUse, entry: OrderIntent, now: Date): string | null {
  const { mandate, used } = use;
  if (now.getTime() >= mandate.expiresAt.getTime()) return 'the mandate of the bot has expired';
  if (!mandate.sides.includes(entry.side)) return `the mandate of the bot does not allow ${entry.side} entries`;
  const market = mandate.markets.find((m) => m.asset === entry.market);
  const bound = orderBound(entry);
  if (market === undefined || bound === null) return 'the mandate of the bot does not cover this market';
  const limit = entry.side === 'buy' ? market.maxBuyPrice : market.minSellPrice;
  const outside = limit === null || compareDecimals(bound, limit) * (entry.side === 'buy' ? 1 : -1) > 0;
  if (outside) return 'the price left the band of the mandate of the bot';
  const value = mandateNotional(entry);
  if (compareDecimals(value, mandate.maxOrderNotional) > 0)
    return 'the order is larger than the mandate of the bot allows';
  if (compareDecimals(addDecimals(used, value), mandate.maxTotalNotional) > 0)
    return 'the total of the mandate of the bot is used up';
  return null;
}

export type MandateNotice = 'expired' | 'expiring' | 'band' | 'total';

/**
 * Whether the user should renew the mandate now: it ended or ends within a week, the price left its
 * band, or less than one more largest order fits in its total.
 */
export function mandateNotice(use: MandateUse, mark: DecimalString | null, now: Date): MandateNotice | null {
  const { mandate, used } = use;
  const left = mandate.expiresAt.getTime() - now.getTime();
  if (left <= 0) return 'expired';
  const room = subtractDecimals(mandate.maxTotalNotional, used);
  if (compareDecimals(room, mandate.maxOrderNotional) < 0) return 'total';
  const [market] = mandate.markets;
  if (mark !== null && market !== undefined) {
    const above = market.maxBuyPrice !== null && compareDecimals(mark, market.maxBuyPrice) >= 0;
    const below = market.minSellPrice !== null && compareDecimals(mark, market.minSellPrice) <= 0;
    if (above || below) return 'band';
  }
  return left <= BOT_MANDATE.noticeDays * DAY_MS ? 'expiring' : null;
}

export const MANDATE_NOTICE_TEXT: Readonly<Record<MandateNotice, string>> = {
  expired: 'Its mandate has expired: it opens nothing until you renew it.',
  expiring: 'Its mandate expires within a week: renew it to keep the bot trading.',
  band: 'The price left the band of its mandate: it opens nothing until you renew it.',
  total: 'Its mandate is nearly used up: renew it to keep the bot trading.',
};
