import { describe, expect, it } from 'vitest';
import { InvalidBotParamsError } from '../errors.ts';
import { compileStrategy } from '../strategy/compile.ts';
import { crossDefinition, d } from '../strategy/strategy-fixtures.test-support.ts';
import { defaultSides, parseBotParams, sideChoices } from './params.ts';

const both = compileStrategy(crossDefinition()).definition;
const longOnly = compileStrategy(crossDefinition({ entry: { long: { op: 'regime', is: ['bull'] } } })).definition;

describe('the parameters of a bot', () => {
  it('fills the risk level and the sides from the strategy', () => {
    expect(parseBotParams(both, { market: 'ETH', budget: '250.5' })).toEqual({
      market: 'ETH',
      budget: d('250.5'),
      risk: 'medium',
      sides: 'both',
    });
    expect(parseBotParams(longOnly, { market: 'BTC', budget: '100', risk: 'high' })).toEqual({
      market: 'BTC',
      budget: d('100'),
      risk: 'high',
      sides: 'long',
    });
  });

  it('offers the sides the strategy has an entry for', () => {
    expect(sideChoices(both)).toEqual(['long', 'short', 'both']);
    expect(sideChoices(longOnly)).toEqual(['long']);
    expect(defaultSides(longOnly)).toBe('long');
  });

  it('refuses what the strategy does not expose', () => {
    const refused = [
      { market: 'SOL', budget: '500' },
      { market: 'BTC', budget: '99.99' },
      { market: 'BTC', budget: '10000.01' },
      { market: 'BTC', budget: '1e3' },
      { market: 'BTC', budget: '500', risk: 'extreme' },
      { market: 'BTC', budget: '500', leverage: 10 },
    ];
    for (const raw of refused) expect(() => parseBotParams(both, raw)).toThrow(InvalidBotParamsError);
    expect(() => parseBotParams(longOnly, { market: 'BTC', budget: '500', sides: 'short' })).toThrow(/trades long/);
  });
});
