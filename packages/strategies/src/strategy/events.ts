import type { DecimalString, MarketRegime, OrderIntent, Ticket, TrailDistance } from '@defigents/core';
import type { RegimeOf } from '../conditions/condition.ts';
import type { Bar } from '../indicators/bar.ts';
import type { ProtectionBlock } from './protections.ts';

/**
 * What goes into the strategy step and what comes out (ADR 0042: `step(state, event) → { state,
 * intents }`). The same in backtest, paper and live: the caller says what happened, the step says
 * what to ask for.
 */

/** The bot's figures as its executor knows them at the close of the bar. */
export interface BotAccount {
  /** Signed size of the bot's position, in coins: positive long, negative short, zero flat. */
  readonly position: DecimalString;
  /** The budget plus everything the bot made or lost so far (fees and funding included). */
  readonly equity: DecimalString;
  /** Results (signed) of the bot today (UTC) and since it started. */
  readonly resultToday: DecimalString;
  readonly resultTotal: DecimalString;
}

export type StrategyEvent =
  /** A candle of the strategy's timeframe has closed. */
  | {
      readonly kind: 'bar';
      readonly bar: Bar;
      /** The regime (ADR 0034) from the daily candles, `null` while unknown. */
      readonly regimes: Readonly<Record<RegimeOf, MarketRegime | null>>;
      readonly account: BotAccount;
      /**
       * The price now where the bot trades, when that is not the venue of the candles (ADR 0054): the
       * orders start from it, the indicators stay on the candles. Without it they start from the close.
       */
      readonly price?: DecimalString | null | undefined;
    }
  /** A position of the bot closed (by any exit), with its net result: for the losing streak. */
  | { readonly kind: 'position-closed'; readonly at: number; readonly result: DecimalString };

export type PositionSide = 'long' | 'short';

export type StrategyIntent =
  /** Open a position: the entry and its exits, every price and size rounded to the market's rules. */
  | {
      readonly kind: 'open';
      readonly side: PositionSide;
      readonly ticket: Ticket;
      /** Leverage of the position (isolated margin). */
      readonly leverage: number;
    }
  /** Close the whole position at market (reduce-only). */
  | { readonly kind: 'close'; readonly intent: OrderIntent; readonly reason: 'exit' | 'reverse' }
  /** Set the distance of the position's trailing stop again (a trailing in ATR multiples, per candle). */
  | { readonly kind: 'trail'; readonly distance: TrailDistance };

/** Why an entry signal did not open a position. */
export type EntryBlock = ProtectionBlock | 'no-funds' | 'too-small' | 'invalid-order';

export const ENTRY_BLOCK_TEXT: Readonly<Record<EntryBlock, string>> = {
  'total-loss': 'the total loss limit of the bot is reached',
  'daily-loss': "today's loss limit of the bot is reached",
  'losing-streak': 'the bot pauses after a losing streak',
  'order-rate': 'too many orders in the last minute',
  'no-funds': 'the bot has no funds left to trade',
  'too-small': 'the position would be below the minimum value of this market',
  'invalid-order': 'the order could not be made',
};

export interface Signals {
  readonly entryLong: boolean;
  readonly entryShort: boolean;
  readonly exitLong: boolean;
  readonly exitShort: boolean;
}

export interface StepResult<S> {
  readonly state: S;
  readonly intents: readonly StrategyIntent[];
  /** An entry signal that opened nothing, and why (an event for the bot's log, not an error). */
  readonly blocked: { readonly reason: EntryBlock; readonly message: string } | null;
  /** The conditions at this bar; all false while the strategy warms up. */
  readonly signals: Signals;
}
