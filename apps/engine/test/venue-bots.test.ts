import { decimal, HYPERLIQUID, PACIFICA, PACIFICA_VENUE, perpAssetId } from '@defigents/core';
import { botMandate, catalogStrategy, PACIFICA_BASE_COSTS, parseBotParams } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import {
  BAR,
  closeAt,
  ENTRY,
  ENTRY_CLOSE,
  ENTRY_PRICE,
  HOUR,
  kinds,
  PARAMS,
  roundAt,
  SETTLE,
  world,
  type World,
} from './bot-fixtures.ts';
import { BTC, BTC_PERP, REF } from './fakes.ts';

/**
 * A bot that trades on Pacifica (Agents 8-5, ADR 0054): it decides on Hyperliquid's candles like any
 * other, its orders, its exits, its fees and its funding are Pacifica's.
 */

const PACIFICA_BTC = perpAssetId(PACIFICA, 'BTC');
const SIGNAL = Number(ENTRY_PRICE);
/** Half a percent above Hyperliquid: near enough to open. */
const ABOVE = (SIGNAL * 1.005).toFixed(1);
const priceOf = (shift: number): string => (SIGNAL * shift).toFixed(1);

async function opened(price = ABOVE, w: World = world({ venue: PACIFICA_VENUE })): Promise<World> {
  await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
  await roundAt(w, ENTRY_CLOSE + SETTLE, price, ENTRY_PRICE);
  return w;
}

const position = (w: World) => {
  const saved = w.store.writes.at(-1)?.state as {
    book: { ledger: { position: { entryPrice: string; stop: string; size: string } | null; fees: string } };
  };
  return saved.book.ledger;
};

describe('a paper bot on Pacifica', () => {
  it("follows Hyperliquid's candles and fills at Pacifica's price, with Pacifica's fee", async () => {
    const w = await opened();
    expect(kinds(w.store)).toEqual(['opened']);
    expect(w.data.candlesAfter(BTC, '4h', null).length).toBeGreaterThan(300);
    expect(w.data.candlesAfter(PACIFICA_BTC, '4h', null)).toEqual([]);
    const { position: held, fees } = position(w);
    const entry = Number(held?.entryPrice);
    expect(entry).toBeGreaterThan(Number(ABOVE));
    // The spread and the impact, on candles where little trades.
    expect(entry).toBeLessThan(Number(ABOVE) * 1.003);
    expect(Number(fees)).toBeCloseTo(entry * Number(held?.size) * Number(PACIFICA_BASE_COSTS.takerFee), 4);
  });

  it("keeps the stop as far from Pacifica's price as the same bot on Hyperliquid from its own", async () => {
    const there = position(await opened()).position;
    const here = position(await opened(ENTRY_PRICE, world())).position;
    const distance = (stop: string | undefined, price: string): number => Number(price) - Number(stop);
    expect(distance(there?.stop, ABOVE)).toBeCloseTo(distance(here?.stop, ENTRY_PRICE), 0);
    expect(Number(there?.stop)).toBeGreaterThan(Number(here?.stop));
  });

  it("closes when Pacifica's price touches the stop, whatever Hyperliquid's does", async () => {
    const w = await opened();
    const stop = Number(position(w).position?.stop);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 10_000, ABOVE, String(stop - 5));
    expect(kinds(w.store)).toEqual(['opened']);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 20_000, String(stop - 1), ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['opened', 'closed']);
  });

  it('opens nothing while the two prices are more than 1% apart, or one is not known', async () => {
    const far = await opened(priceOf(1.02));
    expect(kinds(far.store)).toEqual(['refused']);
    expect(far.store.events()[0]?.message).toContain("more than 1% from Hyperliquid's");

    const w = world({ venue: PACIFICA_VENUE });
    await roundAt(w, ENTRY_CLOSE - BAR + SETTLE, String(closeAt(ENTRY - 1)));
    w.clock.now = ENTRY_CLOSE + SETTLE;
    w.marks.delete(BTC);
    w.marks.set(PACIFICA_BTC, { price: decimal(ABOVE), at: new Date(w.clock.now) });
    await w.data.poll();
    await w.bots.run();
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.store.events()[0]?.message).toContain('cannot be compared');
  });

  it('pays the funding of Pacifica', async () => {
    const w = await opened();
    await roundAt(w, ENTRY_CLOSE + HOUR + SETTLE, ABOVE);
    await roundAt(w, ENTRY_CLOSE + 2 * HOUR + SETTLE, ABOVE);
    const saved = w.store.writes.at(-1)?.state as { book: { ledger: { funding: string }; fundingMissing: number } };
    expect(Number(saved.book.ledger.funding)).toBeGreaterThan(0);
  });

  it('is left alone by the bots of another venue', async () => {
    const { store } = await opened();
    expect(await store.bots(REF, HYPERLIQUID)).toEqual([]);
    expect(await store.bots(REF, PACIFICA)).toHaveLength(1);
  });
});

describe('a live bot on Pacifica', () => {
  function liveWorld(): World {
    const w = world({ venue: PACIFICA_VENUE, mode: 'live' });
    const { definition } = catalogStrategy('trend-following', 1);
    const mandate = botMandate({
      id: 'mandate-bot',
      instrument: { ...BTC_PERP, venue: PACIFICA, market: PACIFICA_BTC },
      mark: decimal(ENTRY_PRICE),
      params: parseBotParams(definition, PARAMS),
      leverage: 3,
      now: new Date(ENTRY_CLOSE - BAR),
    });
    w.store.live = { ...w.store.live, mandate: { mandate, used: decimal('0') } };
    return w;
  }

  it("sends its entry to Pacifica, its worst price and its stop from Pacifica's price", async () => {
    const w = liveWorld();
    await roundAt(w, ENTRY_CLOSE + SETTLE, ABOVE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['placed']);
    const [entry, stop] = [...w.orders.orders.values()].map((o) => o.order.intent);
    expect(entry).toMatchObject({ venue: PACIFICA, market: PACIFICA_BTC, side: 'buy' });
    const worst = entry?.type.kind === 'market' ? Number(entry.type.worstPrice) : 0;
    expect(worst).toBeGreaterThan(Number(ABOVE));
    expect(stop).toMatchObject({ venue: PACIFICA, market: PACIFICA_BTC, reduceOnly: true });
  });

  it('opens nothing while the two prices are more than 1% apart', async () => {
    const w = liveWorld();
    await roundAt(w, ENTRY_CLOSE + SETTLE, priceOf(0.98), ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.orders.orders.size).toBe(0);
  });

  it('names Pacifica when it holds a position the bot does not know', async () => {
    const w = liveWorld();
    w.orders.held = [
      {
        market: PACIFICA_BTC,
        size: decimal('0.5'),
        entryPrice: decimal(ENTRY_PRICE),
        liquidationPrice: null,
        leverage: 3,
      },
    ];
    const start = ENTRY_CLOSE - BAR + SETTLE;
    for (const wait of [0, 60_000, 130_000]) await roundAt(w, start + wait, ENTRY_PRICE);
    expect(w.store.pauses[0]?.reason).toContain('Pacifica holds 0.5 BTC');
  });
});
