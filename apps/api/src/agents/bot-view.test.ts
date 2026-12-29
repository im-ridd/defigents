import { decimal, HYPERLIQUID, hyperliquidPriceRule, PACIFICA, perpAssetId, type AssetId } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { botView, type ListedMarket } from './bot-view.ts';
import type { BotRow } from './bots-repository.ts';

const BTC = 'venue:hyperliquid/perp:BTC';
const AT = new Date('2026-12-24T06:00:00Z');
const MARKET: ListedMarket = {
  instrument: {
    venue: HYPERLIQUID,
    market: BTC as AssetId,
    symbol: 'BTC',
    venueRef: '0',
    kind: 'perp',
    lot: decimal('0.00001'),
    price: hyperliquidPriceRule('perp', 5),
    minNotional: decimal('10'),
    maxLeverage: 40,
  },
  price: decimal('51000'),
};

/** A long from 50000 as the engine saves it: first stop at 49000, the trailing 2462.9 behind the best price. */
const LONG = {
  side: 'long',
  size: '0.01',
  entryPrice: '50000',
  leverage: 3,
  stop: '49000',
  trailing: { best: '51867', activation: null, distance: { unit: 'price', value: '2462.9' } },
  breakeven: null,
  openedAt: AT.getTime(),
};

function row(position: unknown): BotRow {
  return {
    id: 'bot',
    walletId: 'wallet',
    walletName: 'Bots',
    strategy: 'support-resistance',
    version: 1,
    market: BTC,
    params: { market: 'BTC', budget: '1000', risk: 'high', sides: 'both' },
    mode: 'paper',
    status: 'running',
    reason: null,
    createdAt: AT,
    stoppedAt: null,
    state: { book: { ledger: { position } } },
    equity: '1000',
    dayStart: null,
    trades: 0,
    closeOnStop: false,
    mandate: null,
    venuePosition: null,
    exits: [],
  };
}

const STANDING = { retired: false, newerVersion: null };

const positionOf = (position: unknown, market: ListedMarket | undefined = MARKET) =>
  botView(row(position), { trades: market, signals: market, btcSwings: null }, STANDING).position;

describe('the stop of a paper position', () => {
  it('is the trailing one once it is closer than the first, rounded as the engine does', () => {
    // 51867 − 2462.9 = 49404.1, on the venue's five figures.
    expect(positionOf(LONG)).toMatchObject({ stop: '49405', stopFollows: true, unrealized: '10' });
  });

  it('is the first one while the trailing is further, or has not started', () => {
    const trailing = (best: string | null) => ({ ...LONG, trailing: { ...LONG.trailing, best } });
    expect(positionOf(trailing('50100'))).toMatchObject({ stop: '49000', stopFollows: false });
    expect(positionOf(trailing(null))).toMatchObject({ stop: '49000', stopFollows: false });
    expect(positionOf({ ...LONG, trailing: null })).toMatchObject({ stop: '49000', stopFollows: false });
  });

  it('is where the trailing stop was left, also when its distance has grown since', () => {
    const trailing = { ...LONG.trailing, distance: { unit: 'price', value: '2900' }, stop: '49405' };
    expect(positionOf({ ...LONG, trailing })).toMatchObject({ stop: '49405', stopFollows: true });
  });

  it('is the lowest one above a short', () => {
    const trailing = { best: '48000', activation: null, distance: { unit: 'bps', value: 300 } };
    expect(positionOf({ ...LONG, side: 'short', stop: '51000', trailing })).toMatchObject({
      stop: '49440',
      stopFollows: true,
    });
  });

  it('is the break-even one when that is the closest: it stays where it is', () => {
    const breakeven = { afterGainBps: 200, offsetBps: 10, stop: '50050' };
    expect(positionOf({ ...LONG, breakeven })).toMatchObject({ stop: '50050', stopFollows: false });
  });

  it('is not known without the market’s rules, instead of the first one', () => {
    const view = botView(row(LONG), { trades: undefined, signals: undefined, btcSwings: null }, STANDING);
    expect(view.position).toMatchObject({ entryPrice: '50000', stop: null, stopFollows: false, unrealized: null });
  });
});

describe('a bot that trades on another venue than its signals', () => {
  const pacifica: ListedMarket = {
    instrument: { ...MARKET.instrument, venue: PACIFICA, market: perpAssetId(PACIFICA, 'BTC') },
    price: decimal('51100'),
  };
  const moved = { ...row(LONG), market: perpAssetId(PACIFICA, 'BTC') };

  it('shows its position at the price of the venue it trades on', () => {
    const view = botView(moved, { trades: pacifica, signals: MARKET, btcSwings: null }, STANDING);
    expect(view).toMatchObject({ venue: 'pacifica', price: '51100', position: { unrealized: '11' } });
    expect(botView(row(LONG), { trades: MARKET, signals: MARKET, btcSwings: null }, STANDING)).toMatchObject({
      venue: 'hyperliquid',
      price: '51000',
    });
  });

  it('is shown without a price while its own venue does not answer, whatever the signals’ does', () => {
    const view = botView(moved, { trades: undefined, signals: MARKET, btcSwings: null }, STANDING);
    expect(view).toMatchObject({ price: null, position: { unrealized: null } });
  });
});
