import { compareDecimals, type DecimalString, type Instrument, type OrderIntent } from '@defigents/core';
import type { StrategyIntent } from '../strategy/events.ts';
import { fillPrice, slippageBps, withinWorst, type CostModel } from './costs.ts';
import type { BacktestCandle, Phase } from './history.ts';
import type { BotLedger, BotTrade } from './ledger.ts';
import { exitSideOf, intrabarExits, remainingTakeProfits, type ExitReason, type SimPosition } from './position.ts';

/**
 * Simulated fills (ADR 0042, ADR 0044): what a strategy's intents and its position's exits do to
 * the bot's books. A backtest fills at the open of the next candle and triggers exits on the
 * candles' highs and lows; a paper bot fills at the live price and triggers exits on each price.
 * Both pay the same fees and slippage.
 */

/** Where an intent fills: the price before slippage, and the candle whose volume and range set it. */
export interface FillAt {
  readonly reference: DecimalString;
  readonly candle: BacktestCandle;
  /** The time the books record. */
  readonly at: number;
  readonly phase: Phase;
}

export type IntentOutcome =
  | { readonly kind: 'opened'; readonly position: SimPosition }
  /** A close filled: `trade` once the whole position is closed. */
  | { readonly kind: 'closed'; readonly trade: BotTrade | null }
  /** A market order past its worst price, or an entry while a position is open. */
  | { readonly kind: 'unfilled'; readonly intent: StrategyIntent['kind'] }
  | { readonly kind: 'trailed' }
  /** Nothing to do (a close or a trail without a position). */
  | { readonly kind: 'none' };

function smaller(a: DecimalString, b: DecimalString): DecimalString {
  return compareDecimals(a, b) <= 0 ? a : b;
}

function marketOpen(
  ledger: BotLedger,
  costs: CostModel,
  intent: Extract<StrategyIntent, { kind: 'open' }>,
  fill: FillAt,
): IntentOutcome {
  const { entry } = intent.ticket;
  if (ledger.position !== null || entry.type.kind !== 'market') return { kind: 'unfilled', intent: 'open' };
  const price = fillPrice(fill.reference, entry.side, slippageBps(costs, fill.candle, entry.size, false));
  if (!withinWorst(price, entry.type.worstPrice, entry.side)) return { kind: 'unfilled', intent: 'open' };
  const position = ledger.open({
    side: intent.side,
    ticket: intent.ticket,
    leverage: intent.leverage,
    price,
    at: fill.at,
    phase: fill.phase,
  });
  return { kind: 'opened', position };
}

function marketClose(
  ledger: BotLedger,
  costs: CostModel,
  intent: OrderIntent,
  reason: ExitReason,
  fill: FillAt,
): IntentOutcome {
  const position = ledger.position;
  if (position === null || intent.type.kind !== 'market') return { kind: 'none' };
  const size = smaller(intent.size, position.size);
  const price = fillPrice(fill.reference, intent.side, slippageBps(costs, fill.candle, size, false));
  if (!withinWorst(price, intent.type.worstPrice, intent.side)) return { kind: 'unfilled', intent: 'close' };
  return { kind: 'closed', trade: ledger.closePart(size, price, reason, fill.at) };
}

/** Carries out one intent of the strategy at `fill`. */
export function executeIntent(
  ledger: BotLedger,
  costs: CostModel,
  intent: StrategyIntent,
  fill: FillAt,
): IntentOutcome {
  if (intent.kind === 'close') return marketClose(ledger, costs, intent.intent, intent.reason, fill);
  if (intent.kind === 'open') return marketOpen(ledger, costs, intent, fill);
  const trailing = ledger.position?.trailing;
  if (trailing === undefined || trailing === null) return { kind: 'none' };
  trailing.distance = intent.distance;
  return { kind: 'trailed' };
}

/** Closes the whole position at market at `fill` (a time exit, the end of a backtest, a stopped bot). */
export function closeAtMarket(ledger: BotLedger, costs: CostModel, reason: ExitReason, fill: FillAt): BotTrade | null {
  const position = ledger.position;
  if (position === null) return null;
  const side = exitSideOf(position.side);
  const price = fillPrice(fill.reference, side, slippageBps(costs, fill.candle, position.size, false));
  return ledger.closePart(position.size, price, reason, fill.at);
}

/**
 * The exits that `trigger` (a candle, or one price as a candle) sets off: a liquidation or a stop
 * first, else the take profits it reached. `slippage` is the candle whose volume and range set the
 * slippage. Returns the trade when the position closed.
 */
export function triggeredExits(
  ledger: BotLedger,
  costs: CostModel,
  instrument: Instrument,
  trigger: BacktestCandle,
  slippage: BacktestCandle,
  at: number,
): BotTrade | null {
  const position = ledger.position;
  if (position === null) return null;
  const exits = intrabarExits(position, trigger, instrument);
  const left = remainingTakeProfits(position, trigger);
  for (const exit of exits) {
    if (exit.reason === 'liquidation') return ledger.liquidate(exit, at);
    const size = smaller(exit.size, position.size);
    const side = exitSideOf(position.side);
    const price = fillPrice(exit.reference, side, slippageBps(costs, slippage, size, exit.stop));
    const trade = ledger.closePart(size, price, exit.reason, at);
    if (trade !== null) return trade;
  }
  position.takeProfits = left;
  return null;
}
