import { decimal, type AssetId } from '@defigents/core';
import type { BacktestCandle } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { BotMarketData } from '../src/bots/market-data.ts';
import {
  BAR,
  bar,
  closeAt,
  ENTRY,
  ENTRY_CLOSE,
  ENTRY_PRICE,
  kinds,
  roundAt,
  SETTLE,
  T0,
  world,
  BOT_ID,
  HOUR,
  PARAMS,
} from './bot-fixtures.ts';
import { BTC, REF } from './fakes.ts';

describe('paper bots in the engine (Agents 4-6)', () => {
  it('warms up on the stored candles without acting, then opens at the live price when its bar closes', async () => {
    expect(ENTRY).toBeGreaterThan(306);
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    expect(kinds(w.store)).toEqual([]);
    expect(w.store.writes.length).toBeGreaterThan(0);
    // The first equity point is the budget.
    expect(w.store.writes.find((x) => x.equity !== null)?.equity?.equity).toBe('1000');

    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['opened']);
    const opened = w.store.events()[0];
    expect(opened?.details).toMatchObject({ side: 'long' });
    // The fill: the live price and half the spread (2 bps), plus the impact on the candle's range.
    expect(Number(opened?.details.price)).toBeGreaterThan(Number(ENTRY_PRICE));
    expect(Number(opened?.details.price)).toBeLessThan(Number(ENTRY_PRICE) * 1.001);
  });

  it('closes on its stop when the live price falls through it, and records the trade', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const stop = Number(w.store.events()[0]?.details.stop);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 60_000, String(stop - 1));
    expect(kinds(w.store)).toEqual(['opened', 'closed']);
    const trades = w.store.writes.flatMap((x) => x.trades);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ side: 'long', reason: 'stop' });
    expect(Number(trades[0]?.net)).toBeLessThan(0);
  });

  it('pays the funding of each hour the position is held, once the venue published the rate', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    await roundAt(w, ENTRY_CLOSE + HOUR + SETTLE, ENTRY_PRICE);
    await roundAt(w, ENTRY_CLOSE + 2 * HOUR + SETTLE, ENTRY_PRICE);
    const state = w.store.rows.get(BOT_ID)?.state as { book: { ledger: { funding: string } } };
    expect(Number(state.book.ledger.funding)).toBeGreaterThan(0);
  });

  it('resumes after a restart from its saved state, and checks the candles it missed for its exits', async () => {
    const first = world();
    await roundAt(first, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(first, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const stop = Number(first.store.events()[0]?.details.stop);
    expect(stop).toBeGreaterThan(0);

    // Down for two bars; the candle after the entry fell through the stop meanwhile.
    const again = world({ store: first.store });
    const original = bar(ENTRY + 1);
    const crash = { ...original, low: decimal((stop - 5).toFixed(2)) };
    (again.data as unknown as { candlesAfter: unknown }).candlesAfter = wrap(again.data, ENTRY + 1, crash);
    await roundAt(again, ENTRY_CLOSE + 2 * BAR + SETTLE, String(closeAt(ENTRY + 2)));
    const closed = first.store.events().filter((e) => e.kind === 'closed');
    expect(closed).toHaveLength(1);
    // At the stop, less the stop's slippage: not at the candle's low.
    expect(closed[0]?.details).toMatchObject({ reason: 'stop' });
    const exit = Number(closed[0]?.details.exitPrice);
    expect(exit).toBeLessThan(stop);
    expect(exit).toBeGreaterThan(stop * 0.995);
  });

  it('refuses an entry when the live price is stale', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    w.clock.now = ENTRY_CLOSE + SETTLE;
    w.marks.set(BTC, { price: decimal(ENTRY_PRICE), at: new Date(ENTRY_CLOSE - 60_000) });
    await w.data.poll();
    await w.bots.run();
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.store.events()[0]?.message).toContain('out of date');
  });

  it('does not place an entry it decided too long ago, and says so', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + 11 * 60_000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['missed']);
    // It stays in the bot's log.
    expect(w.store.news()).toEqual([]);
  });

  it('closes the position of a stopped paper bot at the live price', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    const row = w.store.rows.get(BOT_ID);
    if (!row) throw new Error('no bot');
    w.store.rows.set(BOT_ID, { ...row, status: 'stopped' });
    w.bots.reloadSoon();
    await roundAt(w, ENTRY_CLOSE + SETTLE + 5000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['opened', 'closed']);
    expect(w.store.events()[1]?.details).toMatchObject({ reason: 'stopped' });
    const what = { strategy: 'Trend following v1', market: 'BTC', venue: 'Hyperliquid' };
    expect(w.store.news()).toEqual([
      { ...what, stage: 'opened', text: expect.stringMatching(/^Long [\d.]+ BTC at [\d.]+, leverage \d+x$/) as string },
      {
        ...what,
        stage: 'closed',
        text: expect.stringMatching(
          /^Long [\d.]+ BTC closed at [\d.]+ \(the bot was stopped\): −[\d.]+ USDC$/,
        ) as string,
      },
    ]);
    // Flat and stopped: no longer read.
    await expect(w.store.bots(REF, w.venue.venue)).resolves.toEqual([]);
  });

  it('tells once that its strategy was retired, and goes on trading', async () => {
    const w = world();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    const row = w.store.rows.get(BOT_ID);
    if (!row) throw new Error('no bot');
    w.store.rows.set(BOT_ID, { ...row, retiredUntold: true });
    w.bots.reloadSoon();
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    w.bots.reloadSoon();
    await roundAt(w, ENTRY_CLOSE + SETTLE + 5000, ENTRY_PRICE);
    expect(w.store.retirements).toEqual([
      {
        id: BOT_ID,
        message: expect.stringContaining('was retired') as string,
        alert: {
          stage: 'retired',
          strategy: 'Trend following v1',
          market: 'BTC',
          venue: 'Hyperliquid',
          text: expect.stringContaining('was retired') as string,
        },
      },
    ]);
    expect(kinds(w.store)).toEqual(['opened']);
    expect(w.store.rows.get(BOT_ID)?.status).toBe('running');
  });

  it('goes on with its round when the retirement cannot be written, and tells it at the next read', async () => {
    const w = world();
    const row = w.store.rows.get(BOT_ID);
    if (!row) throw new Error('no bot');
    w.store.rows.set(BOT_ID, { ...row, retiredUntold: true });
    w.store.down = true;
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    expect(w.store.retirements).toEqual([]);
    expect(w.store.writes.length).toBeGreaterThan(0);
    w.store.down = false;
    w.bots.reloadSoon();
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE + 20_000, String(closeAt(ENTRY - 1)));
    expect(w.store.retirements).toHaveLength(1);
  });

  it('stops a bot whose parameters are no longer valid, with the reason', async () => {
    const w = world({ params: { ...PARAMS, market: 'DOGE' } });
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(w.store.stops).toHaveLength(1);
    expect(w.store.stops[0]?.reason).toMatch(/^The bot cannot run: /);
    expect(w.store.stops[0]?.alert).toMatchObject({ stage: 'stopped', venue: 'Hyperliquid', market: 'DOGE' });
  });
});

/** The market data with one candle replaced (a crash the engine did not see live). */
function wrap(data: BotMarketData, index: number, replacement: BacktestCandle) {
  const original = data.candlesAfter.bind(data);
  return (market: AssetId, interval: '4h', after: number | null) =>
    original(market, interval, after).map((c) => (c.start.getTime() === T0 + index * BAR ? replacement : c));
}
