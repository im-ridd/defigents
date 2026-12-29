import { decimal, type DecimalString } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { CostModel } from '../backtest/costs.ts';
import type { BacktestCandle } from '../backtest/history.ts';
import { simulate } from '../backtest/simulator.ts';
import { parseBotParams } from '../definition/params.ts';
import { BtcSwings } from '../market/btc-swings.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { bindStrategy, type BotStrategy } from '../strategy/step.ts';
import { BTC_PERP, CROSS_CLOSES, crossDefinition, d, HOUR, START } from '../strategy/strategy-fixtures.test-support.ts';
import { newPaperBot, PaperBot, type PaperBotState } from './paper-bot.ts';

/** No slippage and a 0.1% fee, as in the simulator's tests: the numbers can be followed by hand. */
const COSTS: CostModel = { takerFee: d('0.001'), makerFee: d('0'), spreadBps: 0, impact: 0, stopBps: 0 };
const NO_READINGS = { regimes: { market: null, btc: null }, btcSwings: null } as const;

interface Shape {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

const text = (n: number): DecimalString => decimal(String(n));

function candle(index: number, shape: Shape): BacktestCandle {
  return {
    start: new Date(START + index * HOUR),
    open: text(shape.open),
    high: text(shape.high),
    low: text(shape.low),
    close: text(shape.close),
    volume: d('10'),
    source: 'hyperliquid',
  };
}

const flat = (close: number): Shape => ({ open: close, high: close + 1, low: close - 1, close });

/** The step's fixture: a long decided at the close of candle 5, at 104 (1.42857 BTC, stop 97, take profit 118). */
const WARM = CROSS_CLOSES.slice(0, 6).map((close, i) => candle(i, flat(close)));

function strategy(): BotStrategy {
  const compiled = compileStrategy(crossDefinition());
  const params = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' });
  return bindStrategy(compiled, { params, instrument: BTC_PERP, bot: null });
}

function botOf(state?: PaperBotState): PaperBot {
  const s = strategy();
  return new PaperBot(state ?? newPaperBot(s, d('1000'), START), {
    strategy: s,
    budget: d('1000'),
    costs: COSTS,
    instrument: BTC_PERP,
  });
}

/** Steps the warm-up candles; returns the bot and the intents of the last one. */
function decided(unwatched = false) {
  const bot = botOf();
  let intents = bot.bar({ candle: WARM[0]!, ...NO_READINGS, unwatched }).step.intents;
  for (const c of WARM.slice(1)) intents = bot.bar({ candle: c, ...NO_READINGS, unwatched }).step.intents;
  return { bot, intents };
}

const LAST = WARM[5]!;
const OPENED_AT = START + 6 * HOUR;

describe('PaperBot', () => {
  it('fills the entry at the live price with the fee, and stops out on a live price past the stop', () => {
    const { bot, intents } = decided();
    expect(intents.map((i) => i.kind)).toEqual(['open']);
    const { outcomes } = bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT, phase: 'unknown' });
    expect(outcomes[0]?.kind).toBe('opened');
    const position = bot.book.ledger.position;
    expect(position?.size).toBe('1.42857');
    expect(bot.book.ledger.fees).toBe('0.14857128');

    expect(bot.tick(d('100'), OPENED_AT + 60_000, LAST)).toBeNull();
    const trade = bot.tick(d('96'), OPENED_AT + 120_000, LAST);
    // Past the stop, a stop market fills at the price it finds.
    expect(trade).toMatchObject({ reason: 'stop', exitPrice: '96', side: 'long', closedAt: OPENED_AT + 120_000 });
    expect(bot.book.ledger.position).toBeNull();
    expect(bot.state().closed).toEqual([trade?.net]);
  });

  it('takes the profit at its price, and the next bar tells the strategy', () => {
    const { bot, intents } = decided();
    bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT, phase: 'unknown' });
    const trade = bot.tick(d('118'), OPENED_AT + 60_000, LAST);
    expect(trade).toMatchObject({ reason: 'take-profit', exitPrice: '118' });
    bot.bar({ candle: candle(6, flat(118)), ...NO_READINGS, unwatched: false });
    expect(bot.state().closed).toEqual([]);
  });

  it('checks an unwatched candle on its high and low before the bar', () => {
    const { bot, intents } = decided();
    bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT, phase: 'unknown' });
    const { trades } = bot.bar({
      candle: candle(6, { open: 103, high: 104, low: 95, close: 99 }),
      ...NO_READINGS,
      unwatched: true,
    });
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ reason: 'stop', exitPrice: '97' });
  });

  it('keeps the same books as the backtest when it fills at the next open and follows the candles', () => {
    const after = [
      { open: 104, high: 110, low: 103, close: 108 },
      { open: 108, high: 109, low: 96, close: 99 },
    ];
    const s = strategy();
    const series = [...WARM, ...after.map((shape, i) => candle(6 + i, shape))];
    const backtest = simulate(
      {
        strategy: s,
        instrument: BTC_PERP,
        costs: COSTS,
        candles: series,
        funding: new Map(),
        regimes: { market: [], btc: [] },
        btcSwings: new BtcSwings([]),
        from: START,
        to: START + series.length * HOUR,
      },
      HOUR,
    );
    const { bot, intents } = decided(true);
    const next = series[6]!;
    bot.execute(intents, { reference: next.open, candle: next, at: OPENED_AT, phase: 'unknown' });
    const { trades } = bot.bar({ candle: next, ...NO_READINGS, unwatched: true });
    const second = bot.bar({ candle: series[7]!, ...NO_READINGS, unwatched: true });
    expect([...trades, ...second.trades]).toEqual(backtest.trades);
    expect(bot.book.ledger.cash).toBe(backtest.endEquity);
  });

  it('decides the same when its state goes through JSON at every step', () => {
    const plain = decided().bot;
    let state: PaperBotState | undefined;
    for (const c of WARM) {
      const bot = botOf(state);
      bot.bar({ candle: c, ...NO_READINGS, unwatched: false });
      state = JSON.parse(JSON.stringify(bot.state())) as PaperBotState;
    }
    expect(state).toEqual(plain.state());
  });

  it('accrues the funding of each hour on the position held then, and pays it once the rate is known', () => {
    const { bot, intents } = decided();
    bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT + 1000, phase: 'unknown' });
    const book = bot.book;
    // The hour that ended at OPENED_AT was paid before the position opened: nothing owed.
    expect(book.accrue(d('100'), OPENED_AT + 1000)).toBe(false);
    expect(book.accrue(d('100'), OPENED_AT + HOUR + 5)).toBe(true);
    expect(book.accrue(d('100'), OPENED_AT + HOUR + 6)).toBe(false);
    expect(book.state.accruals.map((a) => a.hour)).toEqual([OPENED_AT]);
    const paid = book.charge(new Map([[OPENED_AT, d('0.0001')]]), OPENED_AT + HOUR + 10);
    // 1.42857 × 100 × 0.0001, paid by a long.
    expect(paid).toBe('0.0142857');
    expect(book.ledger.position?.funding).toBe('0.0142857');
    expect(book.state.accruals).toEqual([]);
    // An hour still without a rate a day later is given up.
    expect(book.accrue(d('100'), OPENED_AT + 2 * HOUR + 5)).toBe(true);
    book.charge(new Map(), OPENED_AT + 27 * HOUR);
    expect(book.state.accruals).toEqual([]);
    expect(book.state.fundingMissing).toBe(1);
  });

  it('pays the funding of a position already closed without counting it in the next one', () => {
    const { bot, intents } = decided();
    bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT, phase: 'unknown' });
    bot.book.accrue(d('100'), OPENED_AT + HOUR + 1);
    bot.tick(d('118'), OPENED_AT + HOUR + 2, LAST);
    const before = bot.book.ledger.cash;
    bot.book.charge(new Map([[OPENED_AT, d('0.0001')]]), OPENED_AT + HOUR + 3);
    expect(bot.book.ledger.cash).toBe(decimal(String(Number(before) - 0.0142857)));
    expect(bot.book.ledger.funding).toBe('0.0142857');
  });

  it('closes everything at market when the bot stops', () => {
    const { bot, intents } = decided();
    bot.execute(intents, { reference: d('104'), candle: LAST, at: OPENED_AT, phase: 'unknown' });
    const trade = bot.closeAll('stopped', { reference: d('110'), candle: LAST, at: OPENED_AT + 5, phase: 'unknown' });
    expect(trade).toMatchObject({ reason: 'stopped', exitPrice: '110' });
    expect(
      bot.closeAll('stopped', { reference: d('110'), candle: LAST, at: OPENED_AT + 6, phase: 'unknown' }),
    ).toBeNull();
  });
});
