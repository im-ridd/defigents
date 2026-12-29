import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';
import { venueCandleView } from './trading.ts';

/**
 * Trade ideas (Agents 14, ADR 0064): trades the app suggests to the platform's own account, which decides by hand.
 * Nothing is ordered. Every idea is followed to its end the same way, taken or not; results are plain numbers in units
 * of what was risked: 1.5 is 15 dollars made for every 10 risked, costs included.
 */

export const tradeIdeaChoice = z.enum(['take', 'pass']);
export type TradeIdeaChoice = z.infer<typeof tradeIdeaChoice>;

export const tradeIdeaEnding = z.enum(['target', 'stop', 'trailing', 'exit', 'time']);
export type TradeIdeaEnding = z.infer<typeof tradeIdeaEnding>;

export const tradeIdeaView = z.object({
  id: uuid,
  /** `Out of a sideways range`. */
  signal: z.string(),
  headline: z.string(),
  coin: z.string(),
  side: z.enum(['long', 'short']),
  /** When its candle closed; the close is the entry. */
  at: isoDate,
  entry: decimalString,
  stop: decimalString,
  /** Null when the stop follows the price instead. */
  target: decimalString.nullable(),
  /** Closed anyway by then. */
  until: isoDate.nullable(),
  /** The end of the time to choose. */
  decideBy: isoDate,
  choice: tradeIdeaChoice.nullable(),
  /** Null while it is open. */
  end: z.object({ ending: tradeIdeaEnding, at: isoDate, price: decimalString, result: z.number() }).nullable(),
});
export type TradeIdeaView = z.infer<typeof tradeIdeaView>;

export const tradeIdeaGroup = z.object({
  count: z.number().int().nonnegative(),
  won: z.number().int().nonnegative(),
  average: z.number().nullable(),
});
export type TradeIdeaGroup = z.infer<typeof tradeIdeaGroup>;

export const tradeIdeasResponse = z.object({
  /** The newest first. */
  open: z.array(tradeIdeaView),
  /** The last ones that ended. */
  ended: z.array(tradeIdeaView),
  record: z.object({
    all: tradeIdeaGroup,
    taken: tradeIdeaGroup,
    passed: tradeIdeaGroup,
    unanswered: tradeIdeaGroup,
    verdict: z.enum(['waiting', 'better', 'no-difference']),
    /** What the verdict waits for: ideas ended, and as many taken and passed. */
    needs: z.object({ ended: z.number().int(), each: z.number().int() }),
  }),
  signals: z.array(
    tradeIdeaGroup.extend({
      name: z.string(),
      timeframe: z.string(),
      coins: z.number().int(),
      /** What it made on past prices, in words. */
      past: z.string(),
      /** At a loss after enough ideas. */
      toDrop: z.boolean(),
    }),
  ),
});
export type TradeIdeasResponse = z.infer<typeof tradeIdeasResponse>;

export const tradeIdeaDetail = z.object({
  idea: tradeIdeaView,
  what: z.string(),
  inFavour: z.array(z.string()),
  against: z.array(z.string()),
  past: z.string(),
  /** The range it came out of; null for the other signals. */
  range: z.object({ top: z.number(), bottom: z.number() }).nullable(),
  /** Where its stop is now, for a stop that follows the price. */
  stopNow: decimalString,
  /** Hyperliquid's candles around it; empty when they cannot be read. */
  candles: z.array(venueCandleView),
  /** The price now; null when it cannot be read, or once the idea ended. */
  price: decimalString.nullable(),
  /** How far behind the best price its stop follows, in dollars; null when the stop stays where it is. */
  trail: decimalString.nullable(),
  /**
   * `open`: it can still be traded as it was measured, and takes a choice if there is none. `moved`: the price has
   * gone too far from the entry. `over`: the time is up, or it ended.
   */
  timing: z.enum(['open', 'moved', 'over']),
});
export type TradeIdeaDetail = z.infer<typeof tradeIdeaDetail>;

export const tradeIdeaChoiceBody = z.object({ choice: tradeIdeaChoice });
export type TradeIdeaChoiceBody = z.infer<typeof tradeIdeaChoiceBody>;
