import type { BotsResponse, BotView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  activeBots,
  awayPercent,
  botCount,
  botHref,
  botLevels,
  eventLook,
  exitPrice,
  mandateDue,
  modeTotals,
  onTrial,
  pausedPaperBots,
  tradeMarks,
  waitingEntries,
} from './bots.ts';

const BOT: BotView = {
  id: '00000000-0000-4000-8000-000000000001',
  walletId: '00000000-0000-4000-8000-000000000002',
  walletName: 'Bots',
  venue: 'hyperliquid',
  strategy: 'breakout',
  version: 1,
  strategyName: 'Breakout',
  retired: false,
  newerVersion: null,
  params: { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' },
  mode: 'paper',
  status: 'running',
  reason: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  stoppedAt: null,
  equity: '1012.5',
  result: '12.5',
  today: '2.5',
  position: null,
  timeframe: '1h',
  price: '100000',
  plan: {
    long: { price: '102000', clear: true, waitsForBtc: null },
    short: { price: '98000', clear: false, waitsForBtc: null },
    exitLong: '97000',
    exitShort: '103000',
  },
  trades: 2,
  closeOnStop: false,
  mandate: null,
};
const LONG: BotView = {
  ...BOT,
  position: {
    side: 'long',
    size: '0.01',
    entryPrice: '99000',
    leverage: 3,
    stop: '96500',
    stopFollows: false,
    unrealized: '10',
    openedAt: '2026-12-20T11:30:00.000Z',
  },
};

describe('the bots of a workspace', () => {
  it('lists and counts the ones not stopped, real funds first', () => {
    const live: BotView = { ...BOT, id: 'live', mode: 'live' };
    const other: BotView = { ...BOT, id: 'other', walletId: 'another' };
    const bots = [BOT, { ...BOT, id: 'old', status: 'stopped' as const }, other, live];
    expect(activeBots(bots).map((b) => b.id)).toEqual(['live', BOT.id, 'other']);
    expect(activeBots(bots, BOT.walletId).map((b) => b.id)).toEqual(['live', BOT.id]);
    expect(botCount(bots)).toBe('1 live bot · 2 paper bots');
    expect(botCount([])).toBe('');
  });

  it('starts again together the simulated bots a pause left still, not the live ones nor those still held', () => {
    const paused: BotView = { ...BOT, status: 'paused' };
    const other: BotView = { ...paused, id: 'other', walletId: 'w2' };
    const live: BotView = { ...paused, id: 'live', mode: 'live' };
    const wallets = [
      { id: BOT.walletId, pausedAt: null },
      { id: 'w2', pausedAt: '2026-12-26T21:42:00.000Z' },
    ];
    const bots = [{ ...BOT, id: 'running' }, paused, other, live];
    expect(pausedPaperBots(bots, { agentsPaused: false, wallets })).toEqual({ ready: [paused], held: 1 });
    expect(pausedPaperBots(bots, { agentsPaused: true, wallets })).toEqual({ ready: [], held: 2 });
  });

  it('calls a trial only what is simulated on a strategy not published', () => {
    const strategies = (stage: string) =>
      [{ id: BOT.strategy, version: BOT.version, stage }] as unknown as BotsResponse['strategies'];
    expect(onTrial(BOT, strategies('paper'))).toBe(true);
    expect(onTrial(BOT, [])).toBe(true);
    expect(onTrial(BOT, strategies('published'))).toBe(false);
    expect(onTrial({ ...BOT, mode: 'live' }, strategies('live'))).toBe(false);
  });

  it('keeps real and simulated money apart, the stopped bots in the total', () => {
    const live = { ...BOT, mode: 'live' as const, today: '-1', result: '4' };
    const stopped = { ...live, status: 'stopped' as const, today: '0', result: '-6' };
    expect(modeTotals([BOT, live, stopped], 'live')).toEqual({ active: 1, bots: 2, today: -1, total: -2 });
    expect(modeTotals([BOT, live, { ...BOT, today: null, result: null }], 'paper')).toEqual({
      active: 2,
      bots: 2,
      today: 2.5,
      total: 12.5,
    });
  });

  it('asks to renew a live mandate from a week before its end', () => {
    const now = Date.parse('2026-12-23T12:00:00.000Z');
    const until = (expiresAt: string): BotView => ({
      ...BOT,
      mode: 'live',
      mandate: {
        expiresAt,
        maxBuyPrice: '150000',
        minSellPrice: null,
        maxOrderNotional: '450',
        maxTotalNotional: '13500',
        leverage: 3,
      },
    });
    expect(mandateDue(until('2027-01-20T12:00:00.000Z'), now)).toBeNull();
    expect(mandateDue(until('2026-12-30T12:00:00.000Z'), now)).toBe('ending');
    expect(mandateDue(until('2026-12-23T11:00:00.000Z'), now)).toBe('missing');
    expect(mandateDue({ ...BOT, mode: 'live' }, now)).toBe('missing');
    expect(mandateDue({ ...BOT, mode: 'live', status: 'stopped' }, now)).toBeNull();
    expect(mandateDue(BOT, now)).toBeNull();
  });

  it('names what happened, and links back to where the page was opened', () => {
    expect(eventLook('refused')).toEqual({ label: 'Entry refused', tone: 'warn' });
    expect(eventLook('something-new')).toEqual({ label: 'something-new', tone: 'neutral' });
    expect([botHref('b-1', false), botHref('b-1', true)]).toEqual([
      '/agents/bot?id=b-1',
      '/agents/bot?id=b-1&from=lab',
    ]);
  });
});

describe('what a bot waits for', () => {
  it('says how far each entry is and whether the trend agrees', () => {
    expect(waitingEntries(BOT)).toEqual([
      { side: 'long', price: '102000', away: expect.closeTo(2) as number, note: 'The trend agrees' },
      { side: 'short', price: '98000', away: expect.closeTo(-2) as number, note: 'The trend is against it' },
    ]);
    expect(awayPercent('102000', null)).toBeNull();
  });

  it('says when Bitcoin must calm down first, whatever the trend', () => {
    const waits = { price: '102000', clear: false, waitsForBtc: 'calm' as const };
    const plan = { long: waits, short: null, exitLong: null, exitShort: null };
    expect(waitingEntries({ ...BOT, plan })[0]?.note).toBe('Opens nothing until Bitcoin is calm');
  });

  it('says when the price is already past the entry, and when no single price decides', () => {
    const [past] = waitingEntries({ ...BOT, price: '102500' });
    expect(past?.note).toBe('Reached: it opens if the candle closes there');
    const crossing = {
      long: { price: null, clear: null, waitsForBtc: null },
      short: null,
      exitLong: null,
      exitShort: null,
    };
    expect(waitingEntries({ ...BOT, plan: crossing })).toEqual([
      { side: 'long', price: null, away: null, note: 'Checked at each close' },
    ]);
  });

  it('waits for nothing in a position, paused, or without a plan', () => {
    expect(waitingEntries(LONG)).toEqual([]);
    expect(waitingEntries({ ...BOT, status: 'paused' })).toEqual([]);
    expect(waitingEntries({ ...BOT, plan: null })).toEqual([]);
  });
});

describe('the lines and marks of a bot’s chart', () => {
  it('draws the entries while flat, the position and its exits while it holds one', () => {
    expect(botLevels(BOT).map((l) => [l.kind, l.price])).toEqual([
      ['entry-long', 102_000],
      ['entry-short', 98_000],
    ]);
    expect(botLevels(LONG).map((l) => [l.kind, l.price])).toEqual([
      ['entry', 99_000],
      ['stop', 96_500],
      ['exit', 97_000],
    ]);
    expect(exitPrice(BOT)).toBeNull();
  });

  it('puts each trade on the candle it happened in, and leaves out the ones before the chart', () => {
    const candles = [{ ts: '2026-12-20T10:00:00.000Z' }, { ts: '2026-12-20T11:00:00.000Z' }];
    const trade = {
      side: 'short' as const,
      openedAt: '2026-12-20T08:00:00.000Z',
      closedAt: '2026-12-20T10:59:00.000Z',
      entryPrice: '101000',
      exitPrice: '100500',
    };
    expect(tradeMarks(candles, [trade], LONG.position)).toEqual([
      { index: 0, price: 100_500, kind: 'close' },
      { index: 1, price: 99_000, kind: 'long' },
    ]);
    expect(tradeMarks([], [trade], null)).toEqual([]);
  });
});
