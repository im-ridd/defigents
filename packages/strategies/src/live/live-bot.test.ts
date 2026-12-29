import { decimal, type DecimalString, type HistoryFill } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { BacktestCandle } from '../backtest/history.ts';
import { parseBotParams } from '../definition/params.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { bindStrategy, type BotStrategy } from '../strategy/step.ts';
import { BTC_PERP, CROSS_CLOSES, crossDefinition, d, HOUR, START } from '../strategy/strategy-fixtures.test-support.ts';
import { bookEquity, bookSize, liveBook, LiveBot, newLiveBot, type TradeLabels } from './live-bot.ts';

const NO_READINGS = { regimes: { market: null, btc: null }, btcSwings: null } as const;
const BTC = BTC_PERP.market;

function strategy(): BotStrategy {
  const compiled = compileStrategy(crossDefinition());
  const params = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' });
  return bindStrategy(compiled, { params, instrument: BTC_PERP, bot: 'bot-1' });
}

let count = 0;
function fill(side: 'buy' | 'sell', size: string, price: string, fee: string, closedPnl = '0', orderId?: string) {
  count += 1;
  const at = new Date(START + count * 60_000);
  const record: HistoryFill = {
    id: `f-${String(count)}`,
    market: BTC,
    side,
    size: d(size),
    price: d(price),
    fee: d(fee),
    at,
    orderId,
    kind: 'trade',
    closedPnl: d(closedPnl),
  };
  return record;
}

const text = (n: number): DecimalString => decimal(String(n));

function candle(index: number, close: number): BacktestCandle {
  return {
    start: new Date(START + index * HOUR),
    open: text(close),
    high: text(close + 1),
    low: text(close - 1),
    close: text(close),
    volume: d('10'),
    source: 'hyperliquid',
  };
}

const LABELS: TradeLabels = {
  reasonOf: (closed, closes) => (closed.closingOrderId ? (closes[closed.closingOrderId] ?? 'stop') : 'liquidation'),
  phaseOf: () => 'bull',
};

describe('a live bot (Agents 4-7)', () => {
  it('reads its position and equity from the fills, with the fees and the funding', () => {
    const entry = fill('buy', '0.5', '100', '0.05', '0', 'entry');
    const book = liveBook(d('1000'), {
      fills: [entry],
      funding: [{ market: BTC, at: new Date(entry.at.getTime() + HOUR), amount: d('-0.2') }],
    });
    expect(bookSize(book)).toBe('0.5');
    // 1000 − 0.05 fee − 0.2 funding + 0.5 × (110 − 100).
    expect(bookEquity(book, d('110'))).toBe('1004.75');
    // Without a price the position counts at its entry.
    expect(bookEquity(book, null)).toBe('999.75');
  });

  it('records each closed trade once, with the reason of the close it placed, and tells the strategy', () => {
    const s = strategy();
    const bot = new LiveBot(newLiveBot(s, d('1000'), START), { strategy: s, budget: d('1000') });
    bot.noteClose('close-1', 'exit');
    const fills = [fill('sell', '1', '100', '0.1', '0', 'entry'), fill('buy', '1', '90', '0.09', '10', 'close-1')];
    const book = liveBook(d('1000'), { fills, funding: [] });
    const [trade] = bot.record(book, LABELS);
    expect(trade).toMatchObject({
      side: 'short',
      gross: '10',
      fees: '0.19',
      funding: '0',
      net: '9.81',
      reason: 'exit',
    });
    expect(bot.record(book, LABELS)).toEqual([]);
    expect(bot.state().closed).toEqual(['9.81']);
    // The next bar hears of it, then forgets it.
    bot.bar(candle(0, 100), NO_READINGS, bot.account(book, null, START));
    expect(bot.state().closed).toEqual([]);
  });

  it('keeps the result of the day from the first look of each UTC day', () => {
    const s = strategy();
    const bot = new LiveBot(newLiveBot(s, d('1000'), START), { strategy: s, budget: d('1000') });
    const book = liveBook(d('1000'), { fills: [fill('buy', '1', '100', '0', '0', 'entry')], funding: [] });
    expect(bot.account(book, d('100'), START + HOUR).resultToday).toBe('0');
    expect(bot.account(book, d('95'), START + 2 * HOUR)).toMatchObject({ resultToday: '-5', resultTotal: '-5' });
    expect(bot.account(book, d('96'), START + 25 * HOUR)).toMatchObject({ resultToday: '0', resultTotal: '-4' });
  });

  it('decides on its bars like the paper bot, and its state goes through JSON', () => {
    const s = strategy();
    let state = newLiveBot(s, d('1000'), START);
    const flat = liveBook(d('1000'), { fills: [], funding: [] });
    let opened = false;
    CROSS_CLOSES.slice(0, 6).forEach((close, i) => {
      const bot = new LiveBot(JSON.parse(JSON.stringify(state)) as typeof state, { strategy: s, budget: d('1000') });
      const step = bot.bar(candle(i, close), NO_READINGS, bot.account(flat, text(close), START + (i + 1) * HOUR));
      opened ||= step.intents.some((intent) => intent.kind === 'open');
      state = bot.state();
    });
    expect(opened).toBe(true);
    expect(state.strategy.lastBar).toBe(START + 5 * HOUR);
  });

  it('prices its orders where it trades, when the candles are another venue’s', () => {
    const s = strategy();
    const bot = new LiveBot(newLiveBot(s, d('1000'), START), { strategy: s, budget: d('1000') });
    const flat = liveBook(d('1000'), { fills: [], funding: [] });
    const intents = CROSS_CLOSES.slice(0, 6).flatMap((close, i) => {
      const account = bot.account(flat, text(close), START + (i + 1) * HOUR);
      return bot.bar(candle(i, close), NO_READINGS, account, d('105')).intents;
    });
    const [open] = intents;
    expect(open?.kind === 'open' && open.ticket.entry.type).toMatchObject({ kind: 'market', worstPrice: '106' });
  });

  it('tells a position opened once', () => {
    const s = strategy();
    const bot = new LiveBot(newLiveBot(s, d('1000'), START), { strategy: s, budget: d('1000') });
    const book = liveBook(d('1000'), { fills: [fill('sell', '2', '100', '0', '0', 'entry')], funding: [] });
    expect(bot.newlyOpened(book)).toMatchObject({ side: 'short', size: '2', entryPrice: '100' });
    expect(bot.newlyOpened(book)).toBeNull();
    expect(bot.finished).toBe(false);
    bot.finish();
    expect(bot.state().finished).toBe(true);
  });

  it('remembers only its latest closes', () => {
    const s = strategy();
    const bot = new LiveBot(newLiveBot(s, d('1000'), START), { strategy: s, budget: d('1000') });
    for (let i = 0; i < 25; i += 1) bot.noteClose(`c-${String(i)}`, 'exit');
    const closes = Object.keys(bot.state().closes);
    expect(closes).toHaveLength(20);
    expect(closes.at(-1)).toBe('c-24');
  });
});
