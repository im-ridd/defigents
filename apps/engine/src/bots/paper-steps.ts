import {
  compareDecimals,
  decimal,
  multiplyDecimals,
  negateDecimal,
  regimeAt,
  riskRefusals,
  riskRefusalText,
  subtractDecimals,
  type AssetId,
  type DecimalString,
} from '@defigents/core';
import type { BacktestCandle, BotTrade, FillAt, IntentOutcome, StrategyIntent } from '@defigents/strategies';
import type { Mark } from '../market.ts';
import type { BotEvent, BotEventKind } from './bot-store.ts';
import type { BotMarketData } from './market-data.ts';
import type { RunningBot } from './running-bot.ts';

/**
 * What a paper bot does each round of the engine (Agents 4-6): the candles that closed (the
 * strategy decides, the risk engine checks, the books fill at the live price), the live price (the
 * position's exits), the funding of each hour, a point of the equity curve each hour.
 */

const HOUR = 3_600_000;
const ZERO = decimal('0');
/** A bar's orders go out only this soon after its close: later the price that decided is gone. */
export const FRESH_MS = 10 * 60_000;
/** A price older than this is not followed: the exits wait for a fresh one. */
const MARK_AGE_MS = 15_000;

export interface PaperContext {
  readonly data: BotMarketData;
  readonly mark: (market: AssetId) => Mark | null;
  readonly now: number;
}

function event(bot: RunningBot, kind: BotEventKind, message: string, details: Record<string, unknown>, at: number) {
  const record: BotEvent = { kind, message, details, at: new Date(at) };
  bot.unsaved.events.push(record);
  bot.unsaved.urgent = true;
}

const sideWord = (side: 'long' | 'short'): string => (side === 'long' ? 'Long' : 'Short');

function recordTrade(bot: RunningBot, trade: BotTrade): void {
  bot.unsaved.trades.push(trade);
  bot.unsaved.changed = true;
  event(
    bot,
    'closed',
    `${sideWord(trade.side)} ${trade.size} ${bot.params.market} closed at ${trade.exitPrice} (${trade.reason}), net ${trade.net}`,
    { side: trade.side, size: trade.size, exitPrice: trade.exitPrice, reason: trade.reason, net: trade.net },
    trade.closedAt,
  );
}

function freshMark(bot: RunningBot, context: PaperContext): Mark | null {
  const mark = context.mark(bot.market);
  return mark !== null && context.now - mark.at.getTime() <= MARK_AGE_MS ? mark : null;
}

function phaseNow(bot: RunningBot, context: PaperContext): FillAt['phase'] {
  return regimeAt(context.data.regimes(bot.market).market, context.now) ?? 'unknown';
}

/** Why the risk engine refuses the entry of an `open` intent; null when it may go. */
function refusal(bot: RunningBot, intent: Extract<StrategyIntent, { kind: 'open' }>, mark: Mark | null, now: number) {
  const { ledger, state } = bot.paper.book;
  const reference = mark?.price ?? ledger.position?.entryPrice ?? null;
  const equity = reference === null ? ledger.cash : ledger.equity(reference);
  const position = ledger.signedSize();
  const refusals = riskRefusals(
    intent.ticket.entry,
    {
      now: new Date(now),
      instrument: bot.instrument,
      mark,
      position,
      accountExposure: reference === null ? ZERO : valueOf(position, reference),
      equity,
      resultToday: subtractDecimals(equity, state.dayStartEquity),
      resultTotal: subtractDecimals(equity, bot.params.budget),
      ordersLastMinute: 0,
      liquidationAfter: null,
    },
    bot.limits,
  );
  return refusals.length === 0 ? null : riskRefusalText(refusals);
}

function valueOf(size: DecimalString, price: DecimalString): DecimalString {
  const value = multiplyDecimals(size, price);
  return compareDecimals(value, ZERO) < 0 ? negateDecimal(value) : value;
}

function recordOutcome(bot: RunningBot, outcome: IntentOutcome, at: number): void {
  if (outcome.kind === 'opened') {
    const { position } = outcome;
    bot.unsaved.changed = true;
    event(
      bot,
      'opened',
      `${sideWord(position.side)} ${position.size} ${bot.params.market} at ${position.entryPrice}, leverage ${String(position.leverage)}x`,
      { side: position.side, size: position.size, price: position.entryPrice, stop: position.stop },
      at,
    );
  } else if (outcome.kind === 'unfilled') {
    event(bot, 'unfilled', 'A market order would have filled past its worst price', { intent: outcome.intent }, at);
  } else if (outcome.kind === 'trailed') {
    bot.unsaved.changed = true;
  }
}

/**
 * The intents of a bar, one after the other (a reversal closes before it opens). An entry needs a
 * fresh price and the risk engine's yes; a close fills at the live price, or at the bar's close
 * when there is none, so an exit is never lost.
 */
function execute(bot: RunningBot, intents: readonly StrategyIntent[], candle: BacktestCandle, context: PaperContext) {
  const { now } = context;
  const mark = freshMark(bot, context);
  const phase = phaseNow(bot, context);
  for (const intent of intents) {
    if (intent.kind === 'open') {
      // The risk engine sees the price as it is, stale or not: it says which.
      const refused = refusal(bot, intent, context.mark(bot.market), now);
      if (refused !== null) {
        event(bot, 'refused', `The ${intent.side} entry was refused: ${refused}`, { side: intent.side }, now);
        continue;
      }
    }
    const reference = mark?.price ?? candle.close;
    const { outcomes, trades } = bot.paper.execute([intent], { reference, candle, at: now, phase });
    for (const outcome of outcomes) recordOutcome(bot, outcome, now);
    for (const trade of trades) recordTrade(bot, trade);
  }
}

/** One closed candle of the bot's timeframe. */
function stepBar(bot: RunningBot, candle: BacktestCandle, context: PaperContext): void {
  const { now } = context;
  const closeAt = candle.start.getTime() + bot.barMs;
  const regimes = context.data.regimes(bot.market);
  const unwatched = bot.watchedFrom === null || candle.start.getTime() < bot.watchedFrom;
  const { step, trades } = bot.paper.bar({
    candle,
    regimes: { market: regimeAt(regimes.market, closeAt), btc: regimeAt(regimes.btc, closeAt) },
    unwatched,
  });
  bot.lastCandle = candle;
  bot.unsaved.changed = true;
  bot.unsaved.urgent = true;
  for (const trade of trades) recordTrade(bot, trade);
  // The warm-up before the bot started decides nothing.
  if (closeAt < bot.createdAt) return;
  if (step.blocked !== null) event(bot, 'blocked', step.blocked.message, { reason: step.blocked.reason }, now);
  if (step.intents.length === 0) return;
  if (now - closeAt <= FRESH_MS) {
    execute(bot, step.intents, candle, context);
    return;
  }
  // Exits still go: a late exit is better than a position the strategy no longer wants.
  const exits = step.intents.filter((i) => i.kind !== 'open');
  if (exits.length > 0) execute(bot, exits, candle, context);
  if (exits.length < step.intents.length) {
    const at = new Date(closeAt).toISOString();
    event(bot, 'missed', `The entry decided at ${at} came too late to be placed`, { closedAt: at }, now);
  }
}

/** The candles that closed since the bot's last bar. */
export function stepBars(bot: RunningBot, context: PaperContext): void {
  const candles = context.data.candlesAfter(bot.market, bot.timeframe, bot.paper.lastBar());
  for (const candle of candles) {
    if (candle.start.getTime() + bot.barMs > context.now) break;
    stepBar(bot, candle, context);
  }
}

/** The live price: the exits it triggers. Without a fresh price the bot stops following until one comes. */
export function followPrice(bot: RunningBot, context: PaperContext): void {
  const mark = freshMark(bot, context);
  if (mark === null) {
    bot.watchedFrom = null;
    return;
  }
  bot.watchedFrom ??= context.now;
  const reference = bot.lastCandle;
  if (bot.paper.book.ledger.position === null || reference === null) return;
  const trade = bot.paper.tick(mark.price, context.now, reference);
  bot.unsaved.changed = true;
  if (trade !== null) recordTrade(bot, trade);
}

/** Accrues the hours that ended, and pays those whose rate the venue published. */
export async function payFunding(bot: RunningBot, context: PaperContext): Promise<void> {
  const { book } = bot.paper;
  const mark = freshMark(bot, context);
  if (mark !== null && book.accrue(mark.price, context.now)) bot.unsaved.changed = true;
  const owed = book.firstOwedHour();
  if (owed === null) return;
  const rates = await context.data.fundingRates(bot.market, owed);
  const before = book.state.accruals.length;
  book.charge(rates, context.now);
  if (book.state.accruals.length !== before) bot.unsaved.changed = true;
}

/** A point of the equity curve at the first round of each hour. */
export function markEquity(bot: RunningBot, context: PaperContext): void {
  const hour = Math.floor(context.now / HOUR) * HOUR;
  if (hour <= bot.equityHour) return;
  const price: DecimalString | undefined = freshMark(bot, context)?.price ?? bot.lastCandle?.close;
  if (price === undefined) return;
  bot.equityHour = hour;
  bot.unsaved.equity = { at: new Date(hour), equity: bot.paper.book.ledger.equity(price) };
}

/** A stopped bot's position closes at the live price; false while there is none. */
export function closeStopped(bot: RunningBot, context: PaperContext): boolean {
  const { ledger } = bot.paper.book;
  if (ledger.position === null) return true;
  const mark = freshMark(bot, context);
  const candle = bot.lastCandle;
  if (mark === null || candle === null) return false;
  const fill: FillAt = { reference: mark.price, candle, at: context.now, phase: phaseNow(bot, context) };
  const trade = bot.paper.closeAll('stopped', fill);
  if (trade !== null) recordTrade(bot, trade);
  return true;
}
