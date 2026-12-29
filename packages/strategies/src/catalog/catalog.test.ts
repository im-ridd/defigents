import { describe, expect, it } from 'vitest';
import { parseBotParams } from '../definition/params.ts';
import { InvalidStrategyError } from '../errors.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { catalogStrategy, STRATEGY_CATALOG, strategyTitle } from './index.ts';

describe('the strategy catalog', () => {
  it('holds definitions that compile, each id and version once', () => {
    const keys = STRATEGY_CATALOG.map((s) => `${s.id}@${s.version}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const definition of STRATEGY_CATALOG) expect(() => compileStrategy(definition)).not.toThrow();
  });

  it('has a faster strategy on hourly candles, ready after 75 candles of 4 hours', () => {
    const breakout = catalogStrategy('breakout');
    expect(breakout.definition).toMatchObject({ version: 1, timeframe: '1h', filterTimeframe: '4h' });
    expect(breakout.warmupBars).toBe(303);
    expect(breakout.definition.params.markets).toEqual(['BTC', 'ETH', 'SOL']);
  });

  it('has one that enters at the market’s own supports and resistances', () => {
    const levels = catalogStrategy('support-resistance');
    expect(levels.definition).toMatchObject({ version: 1, timeframe: '1h', paperOnly: true });
    // Twelve turning points of 41 candles each, and one candle more.
    expect(levels.warmupBars).toBe(493);
  });

  it('shows a clearer name than a frozen definition was written with', () => {
    const { definition } = catalogStrategy('support-resistance');
    expect(definition.name).toBe('Support & resistance');
    expect(STRATEGY_CATALOG.map(strategyTitle)).toEqual([
      'Trend following',
      'Breakout, 3-day high',
      'Breakout, 3-day high, calm BTC only',
      'Breakout, nearest level',
      'Breakout, nearest level, calm BTC only',
    ]);
  });

  it('has a strategy for a calm Bitcoin beside each breakout, different in that alone', () => {
    for (const id of ['breakout', 'support-resistance']) {
      const { definition: always, warmupBars } = catalogStrategy(id);
      const calm = catalogStrategy(`${id}-calm`);
      const { name, summary, entry } = always;
      expect({ ...calm.definition, id, name, summary, entry }).toEqual(always);
      expect(calm.warmupBars).toBe(warmupBars);
      for (const side of ['long', 'short'] as const) {
        const from = entry[side];
        const gate = { op: 'btc-swings', is: 'calm' };
        const conditions = [...(from?.op === 'and' ? from.conditions : []), gate];
        expect(calm.definition.entry[side]).toEqual({ op: 'and', conditions });
      }
    }
  });

  it('says which strategies may not trade real money yet', () => {
    expect(catalogStrategy('breakout').definition.paperOnly).toBe(true);
    expect(catalogStrategy('trend-following').definition.paperOnly).toBe(false);
  });

  it('finds a strategy by id, the latest version unless one is asked', () => {
    const trend = catalogStrategy('trend-following');
    expect(trend.definition).toMatchObject({ id: 'trend-following', version: 1, timeframe: '4h' });
    // The daily EMA 50 on 4-hour candles: 50 days of six candles, plus the partial first day.
    expect(trend.warmupBars).toBeGreaterThanOrEqual(300);
    expect(parseBotParams(trend.definition, { market: 'ETH', budget: '100' })).toMatchObject({ risk: 'medium' });
    expect(() => catalogStrategy('trend-following', 9)).toThrow(InvalidStrategyError);
    expect(() => catalogStrategy('nope')).toThrow(InvalidStrategyError);
  });
});
