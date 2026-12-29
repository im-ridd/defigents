import { decimal, type DecimalString } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import { BtcSwings } from '../market/btc-swings.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { bindStrategy } from '../strategy/step.ts';
import { BTC_PERP, CROSS_CLOSES, crossDefinition, d, HOUR, START } from '../strategy/strategy-fixtures.test-support.ts';
import type { CostModel } from './costs.ts';
import type { BacktestCandle } from './history.ts';
import { liquidationPrice } from './position.ts';
import { simulate, type SimulationResult } from './simulator.ts';

/** No slippage and a 0.1% fee: every fill at its reference price, so the numbers can be followed by hand. */
const COSTS: CostModel = { takerFee: d('0.001'), makerFee: d('0'), spreadBps: 0, impact: 0, stopBps: 0 };

interface Shape {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

function candle(index: number, shape: Shape): BacktestCandle {
  const text = (n: number): DecimalString => decimal(String(n));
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

/**
 * The step's fixture (a long decided at the close of candle 5, at 104: 1.42857 BTC, stop 97, take
 * profit 118), then the candles given.
 */
function candles(after: readonly Shape[]): BacktestCandle[] {
  const before = CROSS_CLOSES.slice(0, 6).map((close, i) =>
    candle(i, { open: close, high: close + 1, low: close - 1, close }),
  );
  return [...before, ...after.map((shape, i) => candle(6 + i, shape))];
}

function run(
  after: readonly Shape[],
  options: {
    definition?: StrategyDefinitionInput;
    funding?: Map<number, DecimalString>;
    from?: number;
    sides?: 'long' | 'short';
  } = {},
): SimulationResult {
  const compiled = compileStrategy(options.definition ?? crossDefinition());
  const params = parseBotParams(compiled.definition, { market: 'BTC', budget: '1000', sides: options.sides });
  const series = candles(after);
  return simulate(
    {
      strategy: bindStrategy(compiled, { params, instrument: BTC_PERP, bot: null }),
      instrument: BTC_PERP,
      costs: COSTS,
      candles: series,
      funding: options.funding ?? new Map(),
      regimes: { market: [], btc: [] },
      btcSwings: new BtcSwings([]),
      from: options.from ?? START,
      to: START + series.length * HOUR,
    },
    HOUR,
  );
}

function onlyTrade(result: SimulationResult) {
  expect(result.trades).toHaveLength(1);
  const [trade] = result.trades;
  if (trade === undefined) throw new Error('no trade');
  return trade;
}

describe('the simulated executor', () => {
  it('fills an entry at the next open, never at the close that decided, and pays the fee both ways', () => {
    const result = run([{ open: 104.5, high: 119, low: 104, close: 118.5 }]);
    const trade = onlyTrade(result);
    expect(trade).toMatchObject({
      side: 'long',
      size: d('1.42857'),
      entryPrice: d('104.5'),
      openedAt: START + 6 * HOUR,
    });
    // The take profit at 118 is reached in the same candle.
    expect(trade).toMatchObject({ exitPrice: d('118'), reason: 'take-profit', closedAt: START + 6 * HOUR });
    // 1.42857 × 13.5 = 19.285695; fees 0.1% of 149.285565 and of 168.57126.
    expect(trade.gross).toBe(d('19.285695'));
    expect(trade.fees).toBe(d('0.31785683'));
    expect(trade.net).toBe(d('18.96783817'));
    expect(result.endEquity).toBe(d('1018.96783817'));
    expect(result.fees).toBe(d('0.31785683'));
  });

  it('leaves an entry unfilled when the next open is past its worst price', () => {
    // The market entry accepts 105 at worst (1% over 104).
    const result = run([{ open: 106, high: 107, low: 105, close: 106 }]);
    expect(result.trades).toEqual([]);
    expect(result.unfilled).toBe(1);
    expect(result.endEquity).toBe(d('1000'));
  });

  it('counts the stop when a candle reaches both the stop and the take profit', () => {
    const trade = onlyTrade(run([{ open: 104.5, high: 119, low: 96, close: 110 }]));
    expect(trade).toMatchObject({ reason: 'stop', exitPrice: d('97') });
    expect(trade.gross).toBe(d('-10.714275'));
  });

  it('fills a stop at the open when the candle opens past it', () => {
    const trade = onlyTrade(
      run([
        { open: 104.5, high: 105, low: 103, close: 104 },
        { open: 95, high: 96, low: 94, close: 95 },
      ]),
    );
    expect(trade).toMatchObject({ reason: 'stop', exitPrice: d('95'), closedAt: START + 7 * HOUR });
  });

  it("closes on the strategy's exit at the next open", () => {
    // The close of candle 6 (100) is under the slow average (101): exit, filled at 99.
    const trade = onlyTrade(
      run([
        { open: 104.5, high: 105, low: 99.5, close: 100 },
        { open: 99, high: 99.5, low: 98, close: 99 },
      ]),
    );
    expect(trade).toMatchObject({ reason: 'exit', exitPrice: d('99'), closedAt: START + 7 * HOUR });
  });

  it('charges a long the funding of each hour it holds, and counts the hours with no rate', () => {
    const funding = new Map([[START + 6 * HOUR, d('0.0001')]]);
    const result = run(
      [
        { open: 104.5, high: 105, low: 103, close: 104 },
        { open: 104, high: 119, low: 103.5, close: 118 },
      ],
      { funding },
    );
    // 1.42857 × 104.5 × 0.0001, then no rate for candle 7.
    expect(onlyTrade(result).funding).toBe(d('0.01492856'));
    expect(result.funding).toBe(d('0.01492856'));
    expect(result).toMatchObject({ fundingHours: 1, fundingMissing: 1 });
  });

  it('moves a trailing stop with the best price, protecting from the next candle on', () => {
    const definition = crossDefinition({
      exits: { stop: { indicator: 'atr', multiple: 2 }, trailing: { distance: { bps: 100 } } },
    });
    const trade = onlyTrade(
      run(
        [
          // Best 110: the trailing stop goes to 108.9 for the next candle (this one's low is under it).
          { open: 104.5, high: 110, low: 104, close: 109 },
          { open: 109, high: 109.5, low: 108, close: 108.5 },
        ],
        { definition },
      ),
    );
    expect(trade).toMatchObject({ reason: 'trailing', exitPrice: d('108.9'), closedAt: START + 7 * HOUR });
  });

  it('closes at the time exit, at the open of its candle', () => {
    const definition = crossDefinition({
      exits: { stop: { indicator: 'atr', multiple: 2 }, timeExit: { bars: 2 } },
    });
    const trade = onlyTrade(
      run(
        [
          { open: 104.5, high: 105, low: 104, close: 104.5 },
          { open: 104.5, high: 106, low: 104, close: 105 },
          { open: 105.5, high: 106, low: 105, close: 105.5 },
        ],
        { definition },
      ),
    );
    expect(trade).toMatchObject({ reason: 'time', exitPrice: d('105.5'), closedAt: START + 8 * HOUR });
  });

  it('liquidates an isolated position whose stop lies past the liquidation price: its margin is lost', () => {
    const definition = crossDefinition({ exits: { stop: { bps: 5_000 } } });
    const trade = onlyTrade(run([{ open: 104.5, high: 105, low: 60, close: 62 }], { definition }));
    expect(trade.reason).toBe('liquidation');
    // 10 USDC at risk over a stop 52 away: 20 USDC at 104. Leverage 3: a third of 0.1923 × 104.5 is lost.
    expect(trade.size).toBe(d('0.1923'));
    expect(trade.gross).toBe(d('-6.69845'));
    // The entry's fee only: a liquidation pays no fee of ours, it takes the margin.
    expect(trade.fees).toBe(d('0.02009535'));
  });

  it('closes what is still open at the last close, and the last point of the curve is the cash', () => {
    const result = run([{ open: 104.5, high: 106, low: 104, close: 105 }]);
    const trade = onlyTrade(result);
    expect(trade).toMatchObject({ reason: 'end', exitPrice: d('105') });
    expect(result.bars.at(-1)?.equity).toBe(result.endEquity);
  });

  it('mirrors everything for a short: it receives funding, its stop is above', () => {
    // Long entries refused: the crossing below at candle 7 (close 90) opens a short at candle 8.
    const funding = new Map([[START + 8 * HOUR, d('0.0001')]]);
    const result = run(
      [
        { open: 104, high: 105, low: 103, close: 104 },
        { open: 90, high: 91, low: 89, close: 90 },
        { open: 89.5, high: 130, low: 88, close: 120 },
      ],
      { sides: 'short', funding },
    );
    const trade = onlyTrade(result);
    expect(trade).toMatchObject({ side: 'short', entryPrice: d('89.5'), reason: 'stop' });
    expect(Number(trade.exitPrice)).toBeGreaterThan(89.5);
    expect(Number(trade.gross)).toBeLessThan(0);
    expect(Number(trade.funding)).toBeLessThan(0);
  });

  it('warms up on the candles before the period without trading them', () => {
    const result = run([{ open: 104.5, high: 119, low: 104, close: 118.5 }], { from: START + 6 * HOUR });
    expect(result.bars.map((b) => b.start)).toEqual([START + 6 * HOUR]);
    expect(onlyTrade(result).reason).toBe('take-profit');
  });
});

describe('the liquidation price', () => {
  it("follows Hyperliquid's isolated margin: maintenance half the margin at the highest leverage", () => {
    // Leverage 10 on a market of 40: (0.1 − 0.0125) / (1 ∓ 0.0125).
    expect(liquidationPrice(d('100'), 'long', 10, 40)).toBe(d('91.13924051'));
    expect(liquidationPrice(d('100'), 'short', 10, 40)).toBe(d('108.64197531'));
  });
});
