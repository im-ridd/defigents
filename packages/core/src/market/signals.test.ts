import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { FigureIndex, marketReading } from './reading.ts';
import { marketSignals, signalTrackRecord, type CoinReading, type SignalObservation } from './signals.ts';

const d = decimal;
const coin = (over: Partial<CoinReading>): CoinReading => ({
  coin: 'BTC',
  price: d('100'),
  change24h: d('0'),
  openInterestChange24h: d('0'),
  fundingYearly: d('0.11'),
  crowdLongShare: d('0.5'),
  smart: null,
  liquidations: null,
  ...over,
});
const kinds = (c: CoinReading, fearGreed: string | null = null) =>
  marketSignals({
    fearGreed: fearGreed === null ? null : d(fearGreed),
    regimes: [],
    premiums: [],
    skews: [],
    coins: [c],
  }).map((s) => [s.kind, s.direction]);

describe('market signals', () => {
  it('reads a crowd leaning long against the best traders as a warning, with its figures', () => {
    const signals = marketSignals({
      fearGreed: null,
      regimes: [],
      premiums: [],
      skews: [],
      coins: [coin({ crowdLongShare: d('0.77'), smart: { longs: 1, shorts: 3 } })],
    });
    expect(signals).toEqual([
      {
        kind: 'smart-vs-crowd',
        subject: 'BTC',
        direction: 'down',
        facts: { crowdLongShare: '0.77', smartLongShare: '0.25' },
      },
      { kind: 'crowd-long', subject: 'BTC', direction: 'down', facts: { crowdLongShare: '0.77' } },
    ]);
  });

  it('needs at least three of the best traders, and a leaning crowd', () => {
    expect(kinds(coin({ crowdLongShare: d('0.77'), smart: { longs: 0, shorts: 2 } }))).toEqual([
      ['crowd-long', 'down'],
    ]);
    expect(kinds(coin({ crowdLongShare: d('0.3'), smart: { longs: 4, shorts: 0 } }))).toEqual([
      ['smart-vs-crowd', 'up'],
      ['crowd-short', 'up'],
    ]);
    expect(kinds(coin({ crowdLongShare: d('0.5'), smart: { longs: 0, shorts: 5 } }))).toEqual([]);
  });

  it('flags extreme funding, and price with open interest moving together', () => {
    expect(kinds(coin({ fundingYearly: d('0.6') }))).toEqual([['funding-high', 'down']]);
    expect(kinds(coin({ fundingYearly: d('-1.32') }))).toEqual([['funding-low', 'up']]);
    expect(kinds(coin({ change24h: d('0.04'), openInterestChange24h: d('0.06') }))).toEqual([['new-longs', 'up']]);
    expect(kinds(coin({ change24h: d('-0.05'), openInterestChange24h: d('0.1') }))).toEqual([['new-shorts', 'down']]);
    // Open interest falling: positions closing, not new money.
    expect(kinds(coin({ change24h: d('0.05'), openInterestChange24h: d('-0.1') }))).toEqual([]);
  });

  it('reads a wave of liquidations on one side, against the open interest of the same venues', () => {
    const liq = (long: string, short: string, openInterest: string | null) =>
      kinds(
        coin({
          liquidations: {
            long: d(long),
            short: d(short),
            openInterest: openInterest === null ? null : d(openInterest),
          },
        }),
      );
    expect(liq('150', '20', '10000')).toEqual([['long-liquidations', 'up']]);
    expect(liq('30', '120', '10000')).toEqual([['short-liquidations', 'down']]);
    // Under 1% of the open interest, or not three times the other side, or without open interest.
    expect(liq('90', '0', '10000')).toEqual([]);
    expect(liq('150', '60', '10000')).toEqual([]);
    expect(liq('150', '0', null)).toEqual([]);
  });

  it('reads extreme fear on bitcoin and the trends of the majors', () => {
    const signals = marketSignals({
      fearGreed: d('8'),
      regimes: [
        { coin: 'BTC', regime: 'bear' },
        { coin: 'ETH', regime: 'range' },
      ],
      premiums: [],
      skews: [],
      coins: [],
    });
    expect(signals.map((s) => [s.kind, s.subject, s.direction])).toEqual([
      ['extreme-fear', 'BTC', 'up'],
      ['trend', 'BTC', 'down'],
    ]);
  });

  it('reads strong US buying and dear protection on the options as signals of the majors', () => {
    const flows = (premium: string, skew: string) =>
      marketSignals({
        fearGreed: null,
        regimes: [],
        premiums: [{ coin: 'BTC', value: d(premium) }],
        skews: [{ coin: 'ETH', value: d(skew) }],
        coins: [],
      }).map((s) => [s.kind, s.subject, s.direction, s.facts]);
    expect(flows('0.0012', '9.5')).toEqual([
      ['coinbase-premium', 'BTC', 'up', { premium: '0.0012' }],
      ['options-skew', 'ETH', 'up', { skew25d: '9.5' }],
    ]);
    expect(flows('-0.001', '-4.2')).toEqual([
      ['coinbase-premium', 'BTC', 'down', { premium: '-0.001' }],
      ['options-skew', 'ETH', 'down', { skew25d: '-4.2' }],
    ]);
    expect(flows('0.0004', '3')).toEqual([]);
  });

  it('builds the reading from the stored figures of now and a day ago', () => {
    const f = (venue: string, metric: string, subject: string, value: string) => ({ venue, metric, subject, value });
    const now = new FigureIndex([
      f('hyperliquid', 'volume-24h', 'ETH', '10'),
      f('hyperliquid', 'volume-24h', 'BTC', '20'),
      f('hyperliquid', 'funding', 'BTC', '0.0001'),
      f('hyperliquid', 'open-interest', 'BTC', '110'),
      f('bybit', 'account-long-share', 'BTC', '0.6'),
      f('binance', 'regime', 'BTC', '-1'),
      f('alternative.me', 'fear-greed', 'market', '8'),
      f('coinbase', 'coinbase-premium', 'BTC', '0.0005'),
      f('deribit', 'skew-25d', 'ETH', '6.1'),
    ]);
    const dayAgo = new FigureIndex([f('hyperliquid', 'open-interest', 'BTC', '100')]);
    const sums = new FigureIndex([
      f('binance', 'liquidations-long', 'BTC', '70'),
      f('okx', 'liquidations-long', 'BTC', '30'),
      f('bybit', 'liquidations-short', 'BTC', '5'),
    ]);
    const reading = marketReading(now, dayAgo, [{ coin: 'BTC', longs: 2, shorts: 1 }], sums);
    expect(reading.coins.map((c) => c.coin)).toEqual(['BTC', 'ETH']);
    expect(reading.coins[0]).toMatchObject({
      fundingYearly: '0.876',
      openInterestChange24h: '0.1',
      crowdLongShare: '0.6',
      smart: { longs: 2, shorts: 1 },
      liquidations: { long: '100', short: '5', openInterest: null },
    });
    expect(reading.coins[1]?.liquidations).toBeNull();
    expect(reading.regimes).toEqual([{ coin: 'BTC', regime: 'bear' }]);
    expect(reading.fearGreed).toBe('8');
    expect(reading.premiums).toEqual([{ coin: 'BTC', value: '0.0005' }]);
    expect(reading.skews).toEqual([{ coin: 'ETH', value: '6.1' }]);
  });
});

describe('signal track record', () => {
  const seen = (direction: 'up' | 'down', price: string, d1: string | null, d7: string | null): SignalObservation => ({
    kind: 'crowd-long',
    direction,
    price: d(price),
    after: { '1d': d1 === null ? null : d(d1), '3d': null, '7d': d7 === null ? null : d(d7) },
  });

  it('counts how often a rule guessed the direction and its average return in that direction', () => {
    const record = signalTrackRecord([seen('down', '100', '90', '110'), seen('down', '100', '105', null)]);
    expect(record).toEqual([
      {
        kind: 'crowd-long',
        observations: 2,
        horizons: {
          '1d': { count: 2, hitRate: '0.5', averageReturn: '0.025' },
          '3d': { count: 0, hitRate: null, averageReturn: null },
          '7d': { count: 1, hitRate: '0', averageReturn: '-0.1' },
        },
      },
    ]);
    expect(signalTrackRecord([])).toEqual([]);
  });
});
