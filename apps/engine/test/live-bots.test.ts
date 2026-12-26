import { decimal, type ClosedPosition, type FillSource, type HistoryFill, type OrderSide } from '@defigents/core';
import { botMandate, catalogStrategy, parseBotParams, type MandateUse } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import { exitReason } from '../src/bots/live-steps.ts';
import {
  BAR,
  BOT_ID,
  closeAt,
  ENTRY,
  ENTRY_CLOSE,
  ENTRY_PRICE,
  kinds,
  PARAMS,
  roundAt,
  SETTLE,
  world,
  type World,
} from './bot-fixtures.ts';
import { BTC, BTC_PERP, marketBuy, REF, stopSell } from './fakes.ts';

/** The live bots in the engine (Agents 4-7): the same strategy as the paper ones, through the engine's orders. */

const DAY = 86_400_000;
const BEFORE_ENTRY = ENTRY_CLOSE - BAR + SETTLE;

function mandateUse(options: { mark?: string; startedAt?: number; used?: string } = {}): MandateUse {
  const compiled = catalogStrategy('trend-following', 1);
  const params = parseBotParams(compiled.definition, PARAMS);
  const mandate = botMandate({
    id: 'mandate-bot',
    instrument: BTC_PERP,
    mark: decimal(options.mark ?? ENTRY_PRICE),
    params,
    leverage: 3,
    now: new Date(options.startedAt ?? ENTRY_CLOSE - DAY),
  });
  return { mandate, used: decimal(options.used ?? '0') };
}

function liveWorld(use: MandateUse | null = mandateUse(), options: { closeOnStop?: boolean } = {}): World {
  const w = world({ mode: 'live' });
  w.store.live = { ...w.store.live, mandate: use };
  if (options.closeOnStop !== undefined) {
    const row = w.store.rows.get(BOT_ID);
    if (row) w.store.rows.set(BOT_ID, { ...row, status: 'stopped', closeOnStop: options.closeOnStop });
  }
  return w;
}

let fillCount = 0;
function fill(orderId: string, side: OrderSide, size: string, price: string, at: number, closedPnl = '0'): HistoryFill {
  fillCount += 1;
  return {
    id: `fill-${String(fillCount)}`,
    market: BTC,
    side,
    size: decimal(size),
    price: decimal(price),
    fee: decimal('0.2'),
    at: new Date(at),
    orderId,
    kind: 'trade',
    closedPnl: decimal(closedPnl),
  };
}

describe('a live bot on a retired strategy (Agents 4-8)', () => {
  it('tells its members too, and stays as it is', async () => {
    const w = liveWorld();
    const row = w.store.rows.get(BOT_ID);
    if (row) w.store.rows.set(BOT_ID, { ...row, retiredUntold: true });
    await roundAt(w, BEFORE_ENTRY, ENTRY_PRICE);
    expect(w.store.retirements).toHaveLength(1);
    expect(w.store.retirements[0]?.alert).toMatchObject({
      stage: 'retired',
      strategy: 'Trend following v1',
      market: 'BTC',
    });
    expect(w.store.rows.get(BOT_ID)?.status).toBe('running');
    expect(w.store.pauses).toEqual([]);
  });
});

/** The venue's position, as the reconciliation stored it. */
function hold(w: World, size: string): void {
  w.orders.held =
    size === '0' ? [] : [{ market: BTC, size: decimal(size), entryPrice: null, liquidationPrice: null, leverage: 3 }];
}

const botOrders = (w: World) => [...w.orders.orders.values()].filter((o) => o.botId === BOT_ID);

/** The bot enters at the entry's close; its entry fills at once. */
async function entered(w: World): Promise<{ entryId: string; stopId: string; size: string }> {
  await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
  const [entry, stop] = botOrders(w);
  if (entry === undefined || stop === undefined) throw new Error('no entry');
  const size = entry.order.intent.size;
  w.store.live = {
    ...w.store.live,
    fills: [fill(entry.order.id, 'buy', size, ENTRY_PRICE, ENTRY_CLOSE + SETTLE + 500)],
  };
  hold(w, size);
  return { entryId: entry.order.id, stopId: stop.order.id, size };
}

describe('live bots in the engine (Agents 4-7)', () => {
  it("sends its entry through the engine's orders in its mandate, with its native stop and its managed exit", async () => {
    const w = liveWorld();
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['placed']);
    const [entry, stop, trailing, ...rest] = botOrders(w);
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      origin: 'bot',
      botId: BOT_ID,
      mandateId: 'mandate-bot',
      leverage: 3,
      parentId: null,
      order: { intent: { side: 'buy', reduceOnly: false, bot: BOT_ID, type: { kind: 'market' } } },
    });
    // Within the platform's cap of one order.
    const value = Number(entry?.order.intent.size) * Number(ENTRY_PRICE);
    expect(value).toBeLessThanOrEqual(500);
    expect(stop).toMatchObject({
      origin: 'bot',
      parentId: entry?.order.id,
      mandateId: 'mandate-bot',
      order: { execution: 'native', intent: { reduceOnly: true, type: { kind: 'trigger', trigger: 'stop' } } },
    });
    expect(trailing).toMatchObject({
      origin: 'bot',
      managedBy: entry?.order.id,
      mandateId: null,
      order: { execution: 'synthetic', intent: { reduceOnly: true, type: { kind: 'trailing' } } },
    });
  });

  it('refuses an entry without a mandate in force, and asks for a renewal', async () => {
    const w = liveWorld(null);
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.store.events()[0]?.message).toContain('no mandate in force');
    expect(botOrders(w)).toEqual([]);
    expect(w.store.alerts.map((a) => a.notice.stage)).toEqual(['mandate']);
    expect(w.store.alerts[0]?.notice).toMatchObject({ reason: expect.stringContaining('expired') as string });
    // The members hear of an entry that never left.
    expect(w.store.news()).toEqual([
      {
        stage: 'skipped',
        strategy: 'Trend following v1',
        market: 'BTC',
        reason: expect.stringMatching(/entry was refused: the bot has no mandate in force: renew it\.$/) as string,
      },
    ]);
  });

  it("refuses an entry above its mandate's band, and asks for a renewal", async () => {
    const w = liveWorld(mandateUse({ mark: '100' }));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['refused']);
    expect(w.store.events()[0]?.message).toContain('band of the mandate');
    expect(w.store.alerts.map((a) => a.notice)).toMatchObject([{ reason: expect.stringContaining('band') as string }]);
  });

  it('tells once an hour that its mandate expires within a week, and still trades', async () => {
    const w = liveWorld(mandateUse({ startedAt: ENTRY_CLOSE - 25 * DAY }));
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 10_000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['placed']);
    expect(w.store.alerts.map((a) => a.notice)).toMatchObject([
      { reason: expect.stringContaining('within a week') as string },
    ]);
  });

  it("records its trades from the venue's fills: opened, then closed by its stop", async () => {
    const w = liveWorld();
    const { entryId, stopId, size } = await entered(w);
    await roundAt(w, ENTRY_CLOSE + SETTLE + 6000, ENTRY_PRICE);
    expect(kinds(w.store)).toEqual(['placed', 'opened']);

    const exit = Number(ENTRY_PRICE) - 5;
    const orders = new Map<string, FillSource>([
      [entryId, { origin: 'bot', type: 'market', trigger: null, manager: null }],
      [stopId, { origin: 'bot', type: 'trigger', trigger: 'stop', manager: null }],
    ]);
    const pnl = (-5 * Number(size)).toFixed(4);
    const closing = fill(stopId, 'sell', size, exit.toFixed(2), ENTRY_CLOSE + 2 * SETTLE + 6000, pnl);
    w.store.live = { ...w.store.live, fills: [...w.store.live.fills, closing], orders };
    hold(w, '0');
    await roundAt(w, ENTRY_CLOSE + SETTLE + 12_000, exit.toFixed(2));
    expect(kinds(w.store)).toEqual(['placed', 'opened', 'closed']);
    const trades = w.store.writes.flatMap((x) => x.trades);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ side: 'long', size, reason: 'stop' });
    expect(Number(trades[0]?.net)).toBeLessThan(0);
  });

  it("keeps its trailing exit's distance, as the strategy moves it, in the engine's memory of the exit", async () => {
    const w = liveWorld();
    await entered(w);
    const trailing = botOrders(w).find((o) => o.order.intent.type.kind === 'trailing');
    const first = trailing?.order.intent.type.kind === 'trailing' ? trailing.order.intent.type.distance : null;
    await roundAt(w, ENTRY_CLOSE + SETTLE + 6000, ENTRY_PRICE);
    // The series' range widens slowly: within a few bars the strategy moves its trailing.
    for (let i = 1; i <= 12; i += 1) await roundAt(w, ENTRY_CLOSE + i * BAR + SETTLE, closeAt(ENTRY + i).toFixed(2));
    const state = w.orders.get(trailing?.order.id ?? '').engineState;
    expect(state?.distance).toMatchObject({ unit: 'price' });
    expect(state?.distance).not.toEqual(first);
    // The order itself is as the bot placed it.
    expect(w.orders.get(trailing?.order.id ?? '').order.intent.type).toEqual(trailing?.order.intent.type);
  });

  it('pauses with an alert when the venue holds a position its fills do not explain for two minutes', async () => {
    const w = liveWorld();
    hold(w, '1');
    await roundAt(w, BEFORE_ENTRY, '180');
    expect(w.store.pauses).toEqual([]);
    await roundAt(w, BEFORE_ENTRY + 121_000, '180');
    expect(w.store.pauses.map((p) => [p.id, p.alert?.stage])).toEqual([[BOT_ID, 'unknown-position']]);
    // Paused, it decides nothing at the entry's close.
    await roundAt(w, ENTRY_CLOSE + SETTLE, ENTRY_PRICE);
    expect(botOrders(w)).toEqual([]);
  });

  it('pauses when Agents or the wallet is paused, without an alert of its own', async () => {
    const w = liveWorld();
    const wallet = [...w.orders.wallets.values()][0];
    if (wallet) w.orders.wallets.set(wallet.walletId, { ...wallet, paused: true });
    await roundAt(w, BEFORE_ENTRY, '180');
    expect(w.store.pauses).toEqual([expect.objectContaining({ alert: null })]);
  });

  it('pauses with an alert when the wallet is flattened', async () => {
    const w = liveWorld();
    w.orders.flatten();
    await roundAt(w, BEFORE_ENTRY, '180');
    expect(w.store.pauses.map((p) => p.alert?.stage)).toEqual(['paused']);
  });

  it("closes its position with the kill switch's close, then finishes", async () => {
    const w = liveWorld(mandateUse(), { closeOnStop: true });
    w.store.live = { ...w.store.live, fills: [fill('entry-1', 'buy', '2', '180', BEFORE_ENTRY - 60_000)] };
    hold(w, '2');
    const stop = w.orders.add(stopSell('2', '170', '160'), { origin: 'bot', botId: BOT_ID, order: { status: 'open' } });
    await roundAt(w, BEFORE_ENTRY, '180');
    expect(w.orders.get(stop).cancelRequested).toBe(true);
    const [close] = botOrders(w).filter((o) => o.order.id !== stop);
    expect(close).toMatchObject({
      origin: 'bot',
      order: { intent: { side: 'sell', size: '2', reduceOnly: true, type: { kind: 'market' } } },
    });

    // The engine sent the cancel and the close, which filled.
    const cancelled = w.orders.get(stop);
    w.orders.orders.set(stop, { ...cancelled, order: { ...cancelled.order, status: 'cancelled' } });
    hold(w, '0');
    const done = fill(close?.order.id ?? '', 'sell', '2', '179', BEFORE_ENTRY + 1000);
    w.store.live = { ...w.store.live, fills: [...w.store.live.fills, done] };
    await roundAt(w, BEFORE_ENTRY + 6000, '179');
    expect(w.store.writes.at(-1)?.state).toMatchObject({ finished: true });
    expect(w.store.writes.flatMap((x) => x.trades)).toEqual([expect.objectContaining({ reason: 'stopped' })]);
    // Finished, it is no longer read.
    expect(await w.store.bots(REF, w.venue.venue)).toEqual([]);
  });

  it('cancels only its entries when stopped without closing, and leaves the position to its exits', async () => {
    const w = liveWorld(mandateUse(), { closeOnStop: false });
    w.store.live = { ...w.store.live, fills: [fill('entry-1', 'buy', '2', '180', BEFORE_ENTRY - 60_000)] };
    hold(w, '2');
    const entry = w.orders.add(marketBuy('1', '190'), { origin: 'bot', botId: BOT_ID, order: { status: 'open' } });
    const stop = w.orders.add(stopSell('2', '170', '160'), { origin: 'bot', botId: BOT_ID, order: { status: 'open' } });
    await roundAt(w, BEFORE_ENTRY, '180');
    expect(w.orders.get(entry).cancelRequested).toBe(true);
    expect(w.orders.get(stop).cancelRequested).toBe(false);
    expect(botOrders(w)).toHaveLength(2);
  });
});

describe('how a live trade ended', () => {
  const closed = (extra: Partial<ClosedPosition>): ClosedPosition =>
    ({ closingKind: 'trade', closingOrderId: 'o-1', ...extra }) as ClosedPosition;
  const order = (extra: Partial<FillSource>): ReadonlyMap<string, FillSource> =>
    new Map([['o-1', { origin: 'bot', type: 'market', trigger: null, manager: null, ...extra }]]);

  it('tells the venue, the bot, its exits and anyone else apart', () => {
    expect(exitReason(closed({ closingKind: 'liquidation' }), {}, new Map())).toBe('liquidation');
    expect(exitReason(closed({ closingOrderId: undefined }), {}, new Map())).toBe('manual');
    expect(exitReason(closed({}), { 'o-1': 'reverse' }, order({}))).toBe('reverse');
    expect(exitReason(closed({}), {}, order({ origin: 'flatten' }))).toBe('flatten');
    expect(exitReason(closed({}), {}, order({ origin: 'user' }))).toBe('manual');
    expect(exitReason(closed({}), {}, order({ type: 'trigger', manager: 'trailing' }))).toBe('trailing');
    expect(exitReason(closed({}), {}, order({ type: 'trigger', trigger: 'take-profit' }))).toBe('take-profit');
    expect(exitReason(closed({}), {}, new Map())).toBe('manual');
  });
});
