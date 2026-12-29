import {
  placeOrderBody,
  type TradeIdeaDetail,
  type VenueMarketsResponse,
  type VenueMarketView,
} from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { exitsOf } from './exit-draft.ts';
import { ideaOrder, type IdeaOrder } from './idea-order.ts';
import { sizeFromValue, ticketFrame } from './trade.ts';

const DAY = 86_400_000;

function plan(change: Partial<TradeIdeaDetail['idea']> = {}, trail: string | null = null) {
  const idea: TradeIdeaDetail['idea'] = {
    id: '7d1f3a52-5c39-4a0e-9d9d-0f2f0a4f4a11',
    signal: 'Out of a sideways range',
    headline: 'MORPHO broke out of its range',
    coin: 'MORPHO',
    side: 'short',
    at: new Date().toISOString(),
    entry: '1.4698',
    stop: '1.5361324913000363',
    target: '1.3756291',
    until: new Date(Date.now() + 12 * DAY).toISOString(),
    decideBy: new Date(Date.now() + DAY / 6).toISOString(),
    choice: 'take',
    end: null,
    ...change,
  };
  return { idea, trail };
}

const market = (change: Partial<VenueMarketView> = {}): VenueMarketView => ({
  market: 'venue:hyperliquid/perp:MORPHO',
  symbol: 'MORPHO',
  mark: '1.47',
  lot: '0.1',
  price: { kind: 'significant', figures: 5, maxDecimals: 5 },
  minNotional: '10',
  maxLeverage: 5,
  closeOnly: null,
  ...change,
});

const venue = (markets: VenueMarketView[], maxOrderNotional = '500') => {
  const response: VenueMarketsResponse = {
    venue: 'venue:hyperliquid',
    network: 'mainnet',
    markets,
    slippageBps: 100,
    maxOrderNotional,
    maxLeverage: 5,
  };
  return { name: 'Hyperliquid', markets: response };
};

function orderOf(result: ReturnType<typeof ideaOrder>): IdeaOrder {
  if ('problem' in result) throw new Error(result.problem);
  return result;
}

/** The order as the API would take it, once confirmed. */
function sentFrom({ start }: IdeaOrder, on: VenueMarketView): unknown {
  const size = sizeFromValue(start.amount, on.mark ?? '', on.lot) ?? '';
  const frame = ticketFrame({ side: start.side, type: 'market', size, price: '' }, on);
  if (frame === null) throw new Error('no price');
  const exits = exitsOf(start.exits, frame, new Date());
  if ('problem' in exits) throw new Error(exits.problem);
  const body = { market: start.market, side: start.side, size, type: 'market', postOnly: false, leverage: 3 };
  return placeOrderBody.parse({ ...body, ...exits.value });
}

describe('a trade idea as an order', () => {
  it('is sized so that its stop loses what was asked, from the price now', () => {
    const order = orderOf(ideaOrder(plan(), '10', venue([market()])));
    // 4.4989% from 1.47 to the stop.
    expect(order.value).toBeCloseTo(222.27, 1);
    expect(order.loses).toBeCloseTo(10, 2);
    expect(order).toMatchObject({ isCut: false, start: { side: 'sell', market: 'venue:hyperliquid/perp:MORPHO' } });
  });

  it('carries the stop, the target and the closing time as the exchange writes them', () => {
    const { idea } = plan();
    const body = sentFrom(orderOf(ideaOrder(plan(), '10', venue([market()]))), market());
    expect(body).toMatchObject({
      side: 'sell',
      stopLosses: [{ price: '1.5361', percent: 100 }],
      takeProfits: [{ price: '1.3756', percent: 100 }],
    });
    // To the minute, whatever the time zone of the browser.
    const { closeAt } = body as { closeAt: string };
    expect(Date.parse(idea.until ?? '') - Date.parse(closeAt)).toBeLessThan(60_000);
    expect(Date.parse(closeAt)).toBeLessThanOrEqual(Date.parse(idea.until ?? ''));
  });

  it('follows the price with a trailing stop when the signal has no target', () => {
    const btc = market({
      market: 'venue:arch/perp:BTC',
      symbol: 'BTC',
      mark: '60010',
      lot: '0.0001',
      price: { kind: 'tick', tick: '1' },
    });
    const breakout = { coin: 'BTC', side: 'long', entry: '60000', stop: '59400', target: null, until: null } as const;
    const order = orderOf(ideaOrder(plan(breakout, '1800.4'), '4', venue([btc])));
    const body = sentFrom(order, btc);
    expect(body).toMatchObject({
      side: 'buy',
      stopLosses: [{ price: '59400', percent: 100 }],
      trailing: { unit: 'price', value: '1800' },
    });
    expect(body).not.toHaveProperty('takeProfits');
    expect(body).not.toHaveProperty('closeAt');
  });

  it('is cut to the largest order, counted at the worst price of a buy', () => {
    const long = { side: 'long', stop: '1.45', target: '1.5' } as const;
    const order = orderOf(ideaOrder(plan(long), '100', venue([market({ mark: '1.4698' })])));
    expect(order.isCut).toBe(true);
    expect(order.start.amount).toBe('495.04');
    expect(order.loses).toBeCloseTo(6.67, 2);
  });

  it('says why it cannot be one', () => {
    const problem = (markets: VenueMarketView[], risk = '10') => ideaOrder(plan(), risk, venue(markets));
    const far = { problem: 'The price on Hyperliquid is too far from the entry of this idea.' };
    expect(problem([])).toEqual({ problem: 'MORPHO is not traded on Hyperliquid from here: choose another exchange.' });
    expect(problem([market({ closeOnly: 'Few trades' })])).toHaveProperty('problem');
    expect(problem([market({ mark: null })])).toEqual({ problem: 'Hyperliquid has no price for MORPHO right now.' });
    expect(problem([market({ mark: '1.51' })])).toEqual(far);
    // The same name for a thousand coins.
    expect(problem([market({ mark: '1470' })])).toEqual(far);
    for (const risk of ['', '0', '-5', 'ten']) {
      expect(problem([market()], risk)).toEqual({ problem: 'Enter how much you accept to lose at the stop.' });
    }
  });
});
