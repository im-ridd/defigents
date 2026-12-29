import { PACIFICA, type ChainId, type Instrument } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import { InvalidBotParamsError, StrategyEventError } from '../errors.ts';
import { compileStrategy } from './compile.ts';
import type { BotAccount, StepResult, StrategyEvent, StrategyIntent } from './events.ts';
import { bindStrategy, type BotStrategy, type StrategyState } from './step.ts';
import {
  barEvent,
  BTC_PERP,
  CROSS_CLOSES,
  crossDefinition,
  d,
  FLAT,
  HOUR,
  hourBar,
  START,
} from './strategy-fixtures.test-support.ts';

function botOf(definition: StrategyDefinitionInput = crossDefinition(), params: object = {}): BotStrategy {
  const compiled = compileStrategy(definition);
  const parsed = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000', ...params });
  return bindStrategy(compiled, { params: parsed, instrument: BTC_PERP, bot: 'bot-1' });
}

/** Runs closes from bar 0, with the account each bar gives; returns every result. */
function run(
  bot: BotStrategy,
  closes: readonly number[],
  account: (index: number) => Partial<BotAccount> = () => ({}),
  state: StrategyState = bot.init(),
): { results: StepResult<StrategyState>[]; state: StrategyState } {
  let current = state;
  const results = closes.map((close, i) => {
    const result = bot.step(current, barEvent(i, close, account(i)));
    current = result.state;
    return result;
  });
  return { results, state: current };
}

function only<K extends StrategyIntent['kind']>(
  intents: readonly StrategyIntent[],
  kind: K,
): Extract<StrategyIntent, { kind: K }> {
  const found = intents.filter((i): i is Extract<StrategyIntent, { kind: K }> => i.kind === kind);
  expect(found).toHaveLength(1);
  const [first] = found;
  if (first === undefined) throw new Error(`no ${kind} intent`);
  return first;
}

/** Long 1.42857 BTC from bar 6 on, as if the entry of bar 5 filled. */
const longAfterEntry = (i: number): Partial<BotAccount> => (i >= 6 ? { position: d('1.42857') } : {});

describe('the strategy step', () => {
  it('waits for the warm-up, then opens a long on the crossing with exact, rounded orders', () => {
    const bot = botOf();
    expect(bot.compiled.warmupBars).toBe(5);
    const { results } = run(bot, CROSS_CLOSES.slice(0, 6));
    expect(results.slice(0, 5).every((r) => r.intents.length === 0)).toBe(true);

    const last = results[5];
    expect(last?.signals).toEqual({ entryLong: true, entryShort: false, exitLong: false, exitShort: false });
    const open = only(last?.intents ?? [], 'open');
    expect(open.side).toBe('long');
    expect(open.leverage).toBe(3);
    // ATR(2) = 3.5 at bar 5, so the stop is 2 × 3.5 under 104 = 97: 7 of risk for 10 USDC (1% of 1000).
    expect(open.ticket.entry).toEqual({
      venue: BTC_PERP.venue,
      market: BTC_PERP.market,
      side: 'buy',
      size: d('1.42857'),
      type: { kind: 'market', worstPrice: d('105') },
      reduceOnly: false,
      bot: 'bot-1',
    });
    const triggers = open.ticket.exits.map((e) => [e.withEntry, e.intent.bot, e.intent.type]);
    expect(triggers).toEqual([
      [true, 'bot-1', { kind: 'trigger', trigger: 'take-profit', triggerPrice: d('118'), worstPrice: d('112.1') }],
      [true, 'bot-1', { kind: 'trigger', trigger: 'stop', triggerPrice: d('97'), worstPrice: d('92.2') }],
    ]);
  });

  it("turns the definition's exits into the ticket's: steps, trailing with activation, break-even, time", () => {
    const bot = botOf(
      crossDefinition({
        sizing: { kind: 'volatility', bps: 100, indicator: 'atr', multiple: 2 },
        exits: {
          stop: { bps: 200 },
          takeProfits: [
            { at: { r: 1 }, percent: 50 },
            { at: { bps: 500 }, percent: 50 },
          ],
          trailing: { distance: { bps: 100 }, activateAfter: { indicator: 'atr', multiple: 1 } },
          breakeven: { after: { r: 0.5 } },
          timeExit: { bars: 24 },
        },
      }),
    );
    const open = only(run(bot, CROSS_CLOSES.slice(0, 6)).results[5]?.intents ?? [], 'open');
    // Volatility sizing: 10 USDC over 2 × ATR 3.5, as with the stop at 2 ATR.
    expect(open.ticket.entry.size).toBe(d('1.42857'));
    const exits = open.ticket.exits.map((e) => [e.withEntry, e.intent.size, e.intent.type]);
    expect(exits).toEqual([
      // 104 − 2% = 101.92, rounded up for a sell: 102, so 1R = 2.
      [
        false,
        d('0.71428'),
        { kind: 'trigger', trigger: 'take-profit', triggerPrice: d('106'), worstPrice: d('100.7') },
      ],
      [
        false,
        d('0.71429'),
        { kind: 'trigger', trigger: 'take-profit', triggerPrice: d('109.2'), worstPrice: d('103.8') },
      ],
      [true, d('1.42857'), { kind: 'trigger', trigger: 'stop', triggerPrice: d('102'), worstPrice: d('96.9') }],
      [false, d('1.42857'), { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: d('107.5') }],
      // Half of 1R is 1 over 104: 96 basis points.
      [false, d('1.42857'), { kind: 'breakeven', afterGainBps: 96, offsetBps: 10 }],
      [false, d('1.42857'), { kind: 'time-exit', at: new Date(START + 30 * HOUR) }],
    ]);
  });

  it('sizes a fixed value, or a share of the budget', () => {
    const fixed = botOf(crossDefinition({ sizing: { kind: 'fixed', notional: '520' } }));
    expect(only(run(fixed, CROSS_CLOSES.slice(0, 6)).results[5]?.intents ?? [], 'open').ticket.entry.size).toBe(d('5'));
    const share = botOf(crossDefinition({ sizing: { kind: 'budget', bps: 2_600 } }));
    // 26% of 1000 = 260 USDC at 104.
    expect(only(run(share, CROSS_CLOSES.slice(0, 6)).results[5]?.intents ?? [], 'open').ticket.entry.size).toBe(
      d('2.5'),
    );
  });

  it('opens nothing on a side the user did not choose', () => {
    const { results } = run(botOf(crossDefinition(), { sides: 'short' }), CROSS_CLOSES.slice(0, 6));
    expect(results[5]?.signals.entryLong).toBe(true);
    expect(results[5]?.intents).toEqual([]);
    expect(results[5]?.blocked).toBeNull();
  });

  it('closes the long on its exit signal when it may not reverse', () => {
    const { results } = run(botOf(crossDefinition(), { sides: 'long' }), CROSS_CLOSES, longAfterEntry);
    expect(results[6]?.intents).toEqual([]);
    const close = only(results[7]?.intents ?? [], 'close');
    expect(close.reason).toBe('exit');
    expect(close.intent).toEqual({
      venue: BTC_PERP.venue,
      market: BTC_PERP.market,
      side: 'sell',
      size: d('1.42857'),
      type: { kind: 'market', worstPrice: d('89.1') },
      reduceOnly: true,
      bot: 'bot-1',
    });
    expect(results[7]?.intents).toHaveLength(1);
  });

  it('reverses: closes the long, then opens the short', () => {
    const { results } = run(botOf(), CROSS_CLOSES, longAfterEntry);
    const intents = results[7]?.intents ?? [];
    expect(intents.map((i) => i.kind)).toEqual(['close', 'open']);
    expect(only(intents, 'close').reason).toBe('reverse');
    const open = only(intents, 'open');
    expect(open.side).toBe('short');
    expect(open.ticket.entry.side).toBe('sell');
  });

  it('holds back a new position past the loss of the day, and says why', () => {
    const { results } = run(botOf(), CROSS_CLOSES.slice(0, 6), () => ({ resultToday: d('-50') }));
    expect(results[5]?.intents).toEqual([]);
    expect(results[5]?.blocked).toEqual({ reason: 'daily-loss', message: "today's loss limit of the bot is reached" });
  });

  it('holds back a new position past the total loss', () => {
    const { results } = run(botOf(), CROSS_CLOSES.slice(0, 6), () => ({ resultTotal: d('-200') }));
    expect(results[5]?.blocked?.reason).toBe('total-loss');
  });

  it('sizes on what is left when the bot has lost, and refuses below the market minimum', () => {
    const smaller = run(botOf(), CROSS_CLOSES.slice(0, 6), () => ({ equity: d('500') })).results[5];
    expect(only(smaller?.intents ?? [], 'open').ticket.entry.size).toBe(d('0.71428'));
    const tiny = run(botOf(), CROSS_CLOSES.slice(0, 6), () => ({ equity: d('40') })).results[5];
    expect(tiny?.blocked?.reason).toBe('too-small');
    const none = run(botOf(), CROSS_CLOSES.slice(0, 6), () => ({ equity: d('-1') })).results[5];
    expect(none?.blocked?.reason).toBe('no-funds');
  });

  it('scales the size with the risk level and caps it at the budget times the leverage', () => {
    const high = run(botOf(crossDefinition(), { risk: 'high' }), CROSS_CLOSES.slice(0, 6)).results[5];
    expect(only(high?.intents ?? [], 'open').ticket.entry.size).toBe(d('2.85714'));
    // 50 times the budget wanted, but 1000 × 2 (low leverage) / 105.04 (the worst entry price) is the most.
    const capped = botOf(crossDefinition({ sizing: { kind: 'budget', bps: 500_000 } }), { risk: 'low' });
    const open = only(run(capped, CROSS_CLOSES.slice(0, 6)).results[5]?.intents ?? [], 'open');
    expect(open.ticket.entry.size).toBe(d('19.04036'));
    expect(open.leverage).toBe(2);
  });

  it('pauses after a losing streak, for the bars the strategy says', () => {
    const bot = botOf();
    let state = run(bot, CROSS_CLOSES.slice(0, 5)).state;
    const closed = (result: string): StrategyEvent => ({
      kind: 'position-closed',
      at: START + 4 * HOUR,
      result: d(result),
    });
    state = bot.step(state, closed('-3')).state;
    state = bot.step(state, closed('-4')).state;
    const paused = bot.step(state, barEvent(5, 104));
    expect(paused.blocked?.reason).toBe('losing-streak');
    expect(paused.state.protections.pausedUntil).toBe(START + 7 * HOUR);
    // A win in between resets the streak.
    let other = run(bot, CROSS_CLOSES.slice(0, 5)).state;
    for (const result of ['-3', '1', '-4']) other = bot.step(other, closed(result)).state;
    expect(bot.step(other, barEvent(5, 104)).intents).toHaveLength(1);
  });

  it('keeps to the order rate: a reverse past it only closes', () => {
    const definition = crossDefinition();
    const bot = botOf({ ...definition, protections: { ...definition.protections, maxOrdersPerMinute: 1 } });
    const result = run(bot, CROSS_CLOSES, longAfterEntry).results[7];
    expect(result?.intents.map((i) => i.kind)).toEqual(['close']);
    expect(result?.blocked?.reason).toBe('order-rate');
  });

  it('follows an ATR trailing stop: its distance again at each bar where it changed', () => {
    const definition = crossDefinition({
      exits: { stop: { indicator: 'atr', multiple: 2 }, trailing: { distance: { indicator: 'atr', multiple: 3 } } },
    });
    const bot = botOf(definition, { sides: 'long' });
    const { results } = run(bot, [...CROSS_CLOSES.slice(0, 6), 104, 104, 110], (i) =>
      i >= 6 ? { position: d('1.42857') } : {},
    );
    const trailing = only(results[5]?.intents ?? [], 'open').ticket.exits.find(
      (e) => e.intent.type.kind === 'trailing',
    );
    // 3 × ATR 3.5 at the entry.
    expect(trailing?.intent.type).toEqual({
      kind: 'trailing',
      distance: { unit: 'price', value: d('10.5') },
      activationPrice: null,
    });
    // ATR: 2.75 at bar 6, 2.375 at bar 7, then 4.6875 at bar 8 (true range 7 after the jump to 110).
    expect(results.slice(6).map((r) => r.intents)).toEqual([
      [{ kind: 'trail', distance: { unit: 'price', value: d('8.2') } }],
      [{ kind: 'trail', distance: { unit: 'price', value: d('7.1') } }],
      [{ kind: 'trail', distance: { unit: 'price', value: d('14') } }],
    ]);
  });

  it('reads the regime: no long while the market is in a bear phase', () => {
    const longOnBull = crossDefinition({
      entry: {
        long: {
          op: 'and',
          conditions: [
            { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
            { op: 'regime', is: ['bull', 'range'] },
          ],
        },
      },
    });
    const bot = botOf(longOnBull);
    const step = (regime: 'bull' | 'bear' | null) => {
      let state = bot.init();
      let last: StepResult<StrategyState> | undefined;
      CROSS_CLOSES.slice(0, 6).forEach((close, i) => {
        last = bot.step(state, barEvent(i, close, {}, regime));
        state = last.state;
      });
      return last?.intents.length;
    };
    expect(step('bull')).toBe(1);
    expect(step('bear')).toBe(0);
    expect(step(null)).toBe(0);
  });

  it('opens only while Bitcoin is calm, and closes whatever it is', () => {
    const calmOnly = crossDefinition({
      entry: {
        long: {
          op: 'and',
          conditions: [
            { op: 'crosses-above', left: { indicator: 'fast' }, right: { indicator: 'slow' } },
            { op: 'btc-swings', is: 'calm' },
          ],
        },
      },
      exit: { long: { op: 'crosses-below', left: { indicator: 'fast' }, right: { indicator: 'slow' } } },
    });
    const bot = botOf(calmOnly);
    const kinds = (swings: 'calm' | 'agitated' | null, held: string) => {
      let state = bot.init();
      return CROSS_CLOSES.flatMap((close, i) => {
        const step = bot.step(state, barEvent(i, close, { position: d(held) }, null, swings));
        state = step.state;
        return step.intents.filter(({ kind }) => kind !== 'trail').map(({ kind }) => kind);
      });
    };
    expect([kinds('calm', '0'), kinds('agitated', '0'), kinds(null, '0')]).toEqual([['open'], [], []]);
    expect([kinds('calm', '1'), kinds('agitated', '1'), kinds(null, '1')]).toEqual([['close'], ['close'], ['close']]);
  });

  it('gives the same decisions when its state goes through JSON at every bar', () => {
    const bot = botOf();
    const closes = [100, 101, 99, 103, 104, 102, 98, 97, 101, 105, 108, 104, 99, 95, 98, 102, 107];
    const account = (i: number): Partial<BotAccount> => ({ position: d(i % 5 === 0 ? '0' : '0.5') });
    const straight = run(bot, closes, account).results;
    let state = bot.init();
    const saved = closes.map((close, i) => {
      const result = bot.step(JSON.parse(JSON.stringify(state)) as StrategyState, barEvent(i, close, account(i)));
      state = result.state;
      return result;
    });
    expect(saved).toEqual(straight);
    expect(straight.some((r) => r.intents.length > 0)).toBe(true);
  });

  it('refuses bars out of order or off the grid', () => {
    const bot = botOf();
    const { state } = run(bot, [100, 100]);
    expect(() => bot.step(state, barEvent(1, 100))).toThrow(StrategyEventError);
    const off: StrategyEvent = {
      kind: 'bar',
      bar: { ...hourBar(2, 100), time: START + 2 * HOUR + 1 },
      regimes: { market: null, btc: null },
      btcSwings: null,
      account: FLAT,
    };
    expect(() => bot.step(state, off)).toThrow(StrategyEventError);
  });

  it('starts its orders from the price of the venue it trades on, its signals from the candles', () => {
    const bot = botOf();
    const { state } = run(bot, CROSS_CLOSES.slice(0, 5));
    const bar = barEvent(5, 104);
    if (bar.kind !== 'bar') throw new Error('not a bar');
    const own = only(bot.step(state, bar).intents, 'open').ticket;
    const other = only(bot.step(state, { ...bar, price: d('105') }).intents, 'open').ticket;
    const stopOf = (ticket: typeof own) =>
      ticket.exits.flatMap(({ intent: { type } }) =>
        type.kind === 'trigger' && type.trigger === 'stop' ? [type.triggerPrice] : [],
      );
    // The stop is 7 away from the price in both: two ATR of the candles.
    expect([stopOf(own), stopOf(other)]).toEqual([['97'], ['98']]);
    expect(bot.step(state, { ...bar, price: null }).intents).toEqual(bot.step(state, bar).intents);
  });

  it('is bound to its market, on the perps of a venue the app serves', () => {
    const compiled = compileStrategy(crossDefinition());
    const params = parseBotParams(compiled.definition, { market: 'ETH', budget: '1000' });
    expect(() => bindStrategy(compiled, { params, instrument: BTC_PERP, bot: null })).toThrow(InvalidBotParamsError);
    const spot = { ...BTC_PERP, kind: 'spot' as const };
    const btc = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' });
    const bound = (instrument: Instrument) => () => bindStrategy(compiled, { params: btc, instrument, bot: null });
    expect(bound(spot)).toThrow(InvalidBotParamsError);
    expect(bound({ ...BTC_PERP, venue: PACIFICA })).not.toThrow();
    expect(bound({ ...BTC_PERP, venue: 'venue:nowhere' as ChainId })).toThrow(InvalidBotParamsError);
  });
});
