import type { VenueMarketsResponse, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import type { LinkedExit } from './position.ts';
import {
  bodyOf,
  deskLevels,
  EMPTY_FORM,
  firstMarket,
  onMarket,
  readTicket,
  ticketLevels,
  type TicketContext,
  type TicketForm,
  type TicketReading,
} from './ticket-form.ts';
import { PERP_VENUES } from './venues.ts';

const BTC = 'venue:hyperliquid/perp:BTC';
const ETH = 'venue:hyperliquid/perp:ETH';

function market(over: Partial<VenueMarketView>): VenueMarketView {
  return {
    market: BTC,
    symbol: 'BTC',
    lot: '0.00001',
    price: { kind: 'significant', figures: 5, maxDecimals: 1 },
    minNotional: '10',
    maxLeverage: 40,
    closeOnly: null,
    mark: '100000',
    ...over,
  };
}

const markets = (list: VenueMarketView[]): VenueMarketsResponse => ({
  venue: 'hyperliquid',
  network: 'mainnet',
  markets: list,
  maxOrderNotional: '500',
  maxLeverage: 40,
  slippageBps: 100,
});

const held: VenuePositionView = {
  market: BTC,
  side: 'long',
  size: '0.002',
  entryPrice: '95000',
  value: '200',
  unrealizedPnl: '10',
  leverage: '5',
  liquidationPrice: '78000',
};

function context(over: Partial<TicketContext> = {}): TicketContext {
  return {
    venue: PERP_VENUES.hyperliquid,
    markets: markets([market({}), market({ market: ETH, symbol: 'ETH', mark: '4000', maxLeverage: 25 })]),
    free: '300',
    positions: [],
    ...over,
  };
}

const step = (typed: string): TicketForm['exits']['stopLosses'][number] => ({
  id: typed,
  by: 'price',
  typed,
  percent: '100',
});
const form = (over: Partial<TicketForm> = {}): TicketForm => ({ ...EMPTY_FORM, market: BTC, ...over });
const withExits = (target: string, stop: string): TicketForm['exits'] => ({
  ...EMPTY_FORM.exits,
  takeProfits: [step(target)],
  stopLosses: [step(stop)],
});

function read(typed: TicketForm, over: Partial<TicketContext> = {}): TicketReading {
  const reading = readTicket(typed, context(over));
  if (reading === null) throw new Error('No market');
  return reading;
}

const lines = (levels: ReturnType<typeof deskLevels>): string[] =>
  levels.map((l) => `${l.kind} ${l.label} ${String(Math.round(l.price))}`);

describe('the market a ticket opens on', () => {
  it('is that of the position held, else the first with a price that can be opened', () => {
    const eth = { ...held, market: ETH };
    expect(firstMarket(context({ positions: [eth] }))).toBe(ETH);
    const list = [market({ closeOnly: 'thin' }), market({ market: 'a', mark: null }), market({ market: ETH })];
    expect(firstMarket({ markets: markets(list), positions: [held] })).toBe(ETH);
    expect(firstMarket({ markets: markets([]), positions: [] })).toBe('');
  });

  it('takes the prices of the old one away when it changes', () => {
    const typed = form({ type: 'limit', price: '99000', leverage: 30, exits: withExits('110000', '95000') });
    const next = onMarket(typed, ETH, market({ market: ETH, mark: '4000', maxLeverage: 25 }), undefined);
    expect(next).toMatchObject({ market: ETH, leverage: 25, price: '4000' });
    expect(next.exits?.stopLosses[0]?.typed).toBe('');
  });
});

describe('what a ticket reads as', () => {
  it('has nothing to say on a market that cannot be opened', () => {
    expect(readTicket(form({ market: 'gone' }), context())).toBeNull();
  });

  it('starts from the leverage of the position, and says how the two would be together', () => {
    const reading = read(form({ amount: '100' }), { positions: [held] });
    expect(reading.leverage).toEqual({ value: 5, min: 1, held: 5 });
    expect(reading.combined).toMatchObject({ change: 'added', size: 0.003 });
    expect(reading.problem).toBeUndefined();
  });

  it('gives the body the API takes', () => {
    const typed = form({ amount: '100', exits: withExits('110000', '95000') });
    const { draft, frame } = read(typed);
    if (frame === null) throw new Error('No price');
    expect(bodyOf(typed, draft, frame)).toMatchObject({
      market: BTC,
      side: 'buy',
      size: '0.001',
      type: 'market',
      postOnly: false,
      leverage: 3,
      takeProfits: [{ price: '110000', percent: 100 }],
      stopLosses: [{ price: '95000', percent: 100 }],
    });
  });
});

const exit = (over: Partial<LinkedExit>): LinkedExit => ({
  id: 'x',
  kind: 'stop',
  price: '90000',
  size: '0.002',
  share: 100,
  idle: false,
  grows: false,
  pnl: -10,
  closeAt: null,
  moving: false,
  movable: true,
  ...over,
});

describe('the lines on the chart', () => {
  it('are only the price now while nothing is held or typed', () => {
    expect(lines(deskLevels(form(), read(form()), []))).toEqual(['now Now 100000']);
  });

  it('are those of the position, without the exits that have nothing left to do', () => {
    const exits = [
      exit({ kind: 'take-profit', price: '105000' }),
      exit({ kind: 'take-profit', price: '110000' }),
      exit({}),
      exit({ price: '85000', idle: true }),
      exit({ kind: 'time-exit', price: null }),
    ];
    expect(lines(deskLevels(form(), read(form(), { positions: [held] }), exits))).toEqual([
      'now Now 100000',
      'held Your entry 95000',
      'take-profit TP 1 105000',
      'take-profit TP 2 110000',
      'stop SL 90000',
      'liquidation Liq. 78000',
    ]);
  });

  it('call the exits of an order new beside those of a position', () => {
    const typed = form({ amount: '100', exits: withExits('110000', '92000') });
    const reading = read(typed, { positions: [held] });
    const shown = lines(deskLevels(typed, reading, [exit({})]));
    expect(shown).toContain('take-profit New TP 110000');
    expect(shown).toContain('stop New SL 92000');
    expect(shown.at(-1)).toBe(`liquidation Liq. ${String(Math.round(reading.combined?.liquidation ?? 0))}`);
  });

  it('start from the limit of an order that waits', () => {
    const typed = form({ type: 'limit', price: '98000', amount: '100' });
    const reading = read(typed);
    expect(lines(deskLevels(typed, reading, [])).slice(0, 2)).toEqual(['now Now 100000', 'entry Limit 98000']);
    expect(lines(ticketLevels(typed, reading))[0]).toBe('entry Limit 98000');
  });
});
