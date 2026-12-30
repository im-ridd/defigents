import type { TradeOrderView, VenueAccountResponse, VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { exitTrack, isFunded, openRows, openTotals, waitingRows, type PerpRead } from './open-perps.ts';
import { PERP_VENUES } from './venues.ts';

const BTC = 'venue:imperial/perp:BTC';
const ETH = 'venue:hyperliquid/perp:ETH';

const position = (over: Partial<VenuePositionView> = {}): VenuePositionView => ({
  market: BTC,
  side: 'long',
  size: '0.0004',
  entryPrice: '50000',
  value: '20.4',
  unrealizedPnl: '0.4',
  leverage: '5',
  liquidationPrice: '40800',
  ...over,
});

const account = (over: Partial<VenueAccountResponse> = {}): VenueAccountResponse => ({
  venue: 'venue:imperial',
  network: 'mainnet',
  account: 'So1',
  equity: '30',
  withdrawable: '26',
  marginUsed: '4',
  spotUsdc: '0',
  positions: [position()],
  trading: 'enabled',
  tradingKeyExpiresAt: null,
  deposit: null,
  ...over,
});

const order = (over: Partial<TradeOrderView> = {}): TradeOrderView => ({
  id: 'o1',
  market: BTC,
  side: 'sell',
  size: '0.0004',
  filled: '0',
  type: 'stop',
  price: '48000',
  triggerPrice: '49000',
  postOnly: false,
  trailing: null,
  breakevenAfterBps: null,
  closeAt: null,
  reduceOnly: true,
  leverage: null,
  parentId: null,
  managedBy: null,
  replaces: null,
  currentStop: null,
  status: 'open',
  reason: null,
  cancelRequested: false,
  origin: 'user',
  sendMs: null,
  triggerMs: null,
  createdAt: '2026-12-26T10:00:00.000Z',
  updatedAt: '2026-12-26T10:00:00.000Z',
  ...over,
});

const read = (over: Partial<PerpRead> = {}): PerpRead => ({
  wallet: { id: 'w1', name: 'Trading' },
  venue: PERP_VENUES.imperial,
  account: account(),
  failed: false,
  orders: [],
  ...over,
});

describe('what the managed wallets have open', () => {
  it('puts the positions of every exchange in one list, the largest first', () => {
    const eth = account({ positions: [position({ market: ETH, value: '900' })] });
    const rows = openRows([read(), read({ venue: PERP_VENUES.hyperliquid, account: eth })]);
    expect(rows.map((r) => [r.coin, r.venue.name])).toEqual([
      ['ETH', 'Hyperliquid'],
      ['BTC', 'Imperial'],
    ]);
  });

  it('tells how far liquidation is, from the price the value implies', () => {
    // 20.4 over 0.0004 coins is a price of 51,000: 40,800 is 20% under it.
    const [row] = openRows([read()]);
    expect(row?.liquidation?.distance).toBeCloseTo(20);
    expect(row?.liquidation?.near).toBe(false);
    const [close] = openRows([read({ account: account({ positions: [position({ liquidationPrice: '49500' })] }) })]);
    expect(close?.liquidation?.near).toBe(false);
    const [nearer] = openRows([
      read({ account: account({ positions: [position({ liquidationPrice: '40800', value: '16.5' })] }) }),
    ]);
    expect(nearer?.liquidation?.near).toBe(true);
  });

  it('says a stop is missing only once the orders are read', () => {
    expect(openRows([read({ orders: undefined })])[0]?.exits).toBeUndefined();
    expect(openRows([read()])[0]?.exits).toEqual({ stop: 'none', target: 'none' });
    const both = [order(), order({ id: 'o2', type: 'take-profit', triggerPrice: '53000' })];
    expect(openRows([read({ orders: both })])[0]?.exits).toEqual({
      stop: { price: '49000' },
      target: { price: '53000' },
    });
    expect(openRows([read({ orders: [order({ status: 'cancelled' })] })])[0]?.exits?.stop).toBe('none');
  });

  it('tells where the price is between the stop and the target', () => {
    const exits = [order({ triggerPrice: '49000' }), order({ id: 'o2', type: 'take-profit', triggerPrice: '54000' })];
    const trackOf = (over: Partial<VenuePositionView>, orders = exits) => {
      const [row] = openRows([read({ orders, account: account({ positions: [position(over)] }) })]);
      return row === undefined ? undefined : exitTrack(row);
    };
    // In at 50,000 and now at 51,000, on the way from 49,000 to 54,000.
    const [up, down] = [trackOf({ value: '20.4' }), trackOf({ value: '19.8' })];
    expect(up).toMatchObject({ entry: 20, ahead: true });
    expect(up?.now).toBeCloseTo(40);
    expect(down?.ahead).toBe(false);
    expect(down?.now).toBeCloseTo(10);
    // A stop that followed the price past the entry: the entry stays at the start of the way.
    expect(trackOf({ entryPrice: '48000' })).toMatchObject({ entry: 0 });
    expect(trackOf({}, [order()])).toBeNull();
    expect(trackOf({}, [])).toBeNull();
  });

  it('reads a short from its stop down to its target', () => {
    const orders = [
      order({ side: 'buy', triggerPrice: '52000' }),
      order({ id: 'o2', side: 'buy', type: 'take-profit', triggerPrice: '47000' }),
    ];
    const short = account({ positions: [position({ side: 'short', value: '19.6' })] });
    const [row] = openRows([read({ orders, account: short })]);
    const track = row && exitTrack(row);
    expect(track).toMatchObject({ entry: 40, ahead: true });
    expect(track?.now).toBeCloseTo(60);
  });

  it('lists the limit orders that would open a position, not the exits nor what is over', () => {
    const entry = order({
      id: 'e1',
      type: 'limit',
      side: 'buy',
      price: '45000',
      triggerPrice: null,
      reduceOnly: false,
    });
    const orders = [
      entry,
      order(),
      { ...entry, id: 'e2', status: 'filled' as const },
      { ...entry, id: 'e3', cancelRequested: true },
    ];
    expect(waitingRows([read({ orders })]).map((r) => [r.key, r.price])).toEqual([['e1', '45000']]);
  });

  it('adds up profit and free funds once every account answered or failed', () => {
    const lost = read({ venue: PERP_VENUES.pacifica, account: undefined, failed: true });
    expect(openTotals([read(), read({ account: undefined })]).known).toBeUndefined();
    expect(openTotals([read(), read(), lost])).toEqual({
      known: { pnl: 0.8, positions: 2, free: 52 },
      missing: ['Pacifica'],
    });
    expect(openTotals([])).toEqual({ known: { pnl: 0, positions: 0, free: 0 }, missing: [] });
  });

  it('keeps reading the accounts with funds or something open', () => {
    expect(isFunded(account({ equity: '0', positions: [] }))).toBe(false);
    expect(isFunded(account({ equity: '0' }))).toBe(true);
    expect(isFunded(account({ equity: '0', positions: [], spotUsdc: '1' }))).toBe(true);
  });
});
