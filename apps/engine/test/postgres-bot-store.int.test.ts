import { randomUUID } from 'node:crypto';
import { decimal, HYPERLIQUID, newOrder, PACIFICA, perpAssetId } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember } from '@defigents/db/testing/telegram';
import type { BotTrade } from '@defigents/strategies';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresBotStore } from '../src/bots/postgres-bot-store.ts';
import { PostgresEngineStore } from '../src/postgres-store.ts';
import type { VenueScope, WalletRef } from '../src/store.ts';
import { BTC, marketBuy, stopSell } from './fakes.ts';

const SCOPE: VenueScope = { venue: HYPERLIQUID, network: 'mainnet' };

let handle: DatabaseHandle;
let store: PostgresBotStore;
let ref: WalletRef;

const PARAMS = { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' };

async function insertBot(
  status: 'running' | 'stopped' = 'running',
  mode: 'paper' | 'live' = 'paper',
  market: string = BTC,
): Promise<string> {
  const id = randomUUID();
  await withTenant(handle.db, ref, (tx) =>
    tx.insert(schema.bots).values({
      id,
      tenantId: ref.tenantId,
      walletId: ref.walletId,
      strategy: 'trend-following',
      version: 1,
      market,
      params: PARAMS,
      mode,
      status,
      stoppedAt: status === 'stopped' ? new Date() : null,
    }),
  );
  return id;
}

const TRADE: BotTrade = {
  side: 'long',
  openedAt: Date.UTC(2026, 11, 17, 8),
  closedAt: Date.UTC(2026, 11, 17, 12),
  size: decimal('0.01'),
  entryPrice: decimal('100000'),
  exitPrice: decimal('101000'),
  gross: decimal('10'),
  fees: decimal('0.9'),
  funding: decimal('0.1'),
  net: decimal('9'),
  reason: 'take-profit',
  phase: 'bull',
};

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresBotStore(handle.db);
  const tenantId = randomUUID();
  const walletId = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'bot test' });
    const [row] = await tx
      .insert(schema.managedWallets)
      .values({
        tenantId,
        name: 'Bots',
        goal: 'trading',
        origin: 'created',
        state: 'active',
        evmAddress: '0x00000000000000000000000000000000000e0b07',
        confirmedAt: new Date(),
      })
      .returning({ id: schema.managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
  ref = { tenantId, walletId };
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresBotStore', () => {
  it('reads a new bot without state, saves its memory, trades, events and equity, and stops it', async () => {
    const id = await insertBot();
    const [bot] = await store.bots(ref, HYPERLIQUID);
    expect(bot).toMatchObject({ id, strategy: 'trend-following', version: 1, mode: 'paper', status: 'running' });
    expect(bot?.state).toBeNull();

    const hour = new Date(Date.UTC(2026, 11, 17, 12));
    const state = { strategy: { lastBar: 1 }, book: { ledger: { position: null } }, closed: [] };
    await store.save(ref, id, {
      state,
      trades: [TRADE],
      events: [{ kind: 'closed', message: 'Long closed', details: { net: decimal('9') }, at: hour }],
      equity: { at: hour, equity: decimal('1009') },
      news: [],
    });
    // The same hour again replaces its point.
    await store.save(ref, id, {
      state,
      trades: [],
      events: [],
      equity: { at: hour, equity: decimal('1010') },
      news: [],
    });
    expect((await store.bots(ref, HYPERLIQUID))[0]?.state).toEqual(state);

    const read = await withTenant(handle.db, ref, async (tx) => ({
      trades: await tx.select().from(schema.botTrades).where(eq(schema.botTrades.botId, id)),
      events: await tx.select().from(schema.botEvents).where(eq(schema.botEvents.botId, id)),
      equity: await tx.select().from(schema.botEquity).where(eq(schema.botEquity.botId, id)),
    }));
    expect(read.trades).toHaveLength(1);
    expect(read.trades[0]).toMatchObject({ side: 'long', reason: 'take-profit', phase: 'bull' });
    expect(Number(read.trades[0]?.net)).toBe(9);
    expect(read.events.map((e) => e.kind)).toEqual(['closed']);
    expect(read.equity.map((e) => Number(e.equity))).toEqual([1010]);

    await store.stop(ref, id, 'The bot cannot run: gone', null);
    await store.stop(ref, id, 'twice', null);
    expect(await store.bots(ref, HYPERLIQUID)).toEqual([]);
    const stopped = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.bots).where(eq(schema.bots.id, id)),
    );
    expect(stopped[0]).toMatchObject({ status: 'stopped', reason: 'The bot cannot run: gone' });
    expect(stopped[0]?.stoppedAt).not.toBeNull();
  });

  it('tells the members what a paper bot did with the save that writes it, apart from what moves funds', async () => {
    const member = await telegramMember(handle.db, ref.tenantId);
    const id = await insertBot();
    const what = { strategy: 'Trend following v1', market: 'BTC' };
    const once = { dedupKey: `paper-bot:${id}:opened:1`, cooldownSeconds: 60 };
    const notice = { ...what, stage: 'opened' as const, venue: 'Pacifica', text: 'Long 0.01 BTC at 50000' };
    const write = { state: {}, trades: [], events: [], equity: null, news: [{ notice, once }] };
    await store.save(ref, id, write);
    await store.save(ref, id, write);
    await store.alert(ref, {
      notice: { ...what, stage: 'error', reason: 'the venue refused' },
      once: { dedupKey: `bot-error:${id}`, cooldownSeconds: 60 },
    });
    expect(await member.told()).toEqual([
      { kind: 'paper.bot', data: { ...notice, wallet: 'Bots' } },
      { kind: 'agents.bot', data: { ...what, stage: 'error', reason: 'the venue refused', wallet: 'Bots' } },
    ]);
    await store.stop(ref, id, 'done', null);
  });

  it('reads the bots of one venue at a time', async () => {
    const id = await insertBot('running', 'paper', perpAssetId(PACIFICA, 'BTC'));
    expect(await store.bots(ref, HYPERLIQUID)).toEqual([]);
    expect((await store.bots(ref, PACIFICA)).map((b) => b.id)).toEqual([id]);
    await store.stop(ref, id, 'done', null);
    expect(await store.bots(ref, PACIFICA)).toEqual([]);
  });

  it('keeps one live bot per wallet and paper ones beside it, and reads a stopped one while its paper position is open', async () => {
    const id = await insertBot();
    const others = [await insertBot(), await insertBot('running', 'live')];
    await expect(insertBot('running', 'live')).rejects.toThrow();
    expect(new Set((await store.bots(ref, HYPERLIQUID)).map((b) => b.id))).toEqual(new Set([id, ...others]));
    for (const other of others) {
      await store.stop(ref, other, 'done', null);
      await store.save(ref, other, { state: { finished: true }, trades: [], events: [], equity: null, news: [] });
    }
    await store.save(ref, id, {
      state: { book: { ledger: { position: { side: 'long' } } } },
      trades: [],
      events: [],
      equity: null,
      news: [],
    });
    await withTenant(handle.db, ref, (tx) =>
      tx.update(schema.bots).set({ status: 'stopped', stoppedAt: new Date() }).where(eq(schema.bots.id, id)),
    );
    expect((await store.bots(ref, HYPERLIQUID)).map((b) => b.id)).toEqual([id]);
    await store.save(ref, id, {
      state: { book: { ledger: { position: null } } },
      trades: [],
      events: [],
      equity: null,
      news: [],
    });
    expect(await store.bots(ref, HYPERLIQUID)).toEqual([]);
  });

  it("reads a live bot's fills, the orders they came from and its mandate's use; stops it and revokes the mandate", async () => {
    const id = await insertBot('running', 'live');
    const mandateId = randomUUID();
    const startedAt = new Date(Date.now() - 60_000);
    await withTenant(handle.db, ref, (tx) =>
      tx.insert(schema.tradeMandates).values({
        id: mandateId,
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        venue: SCOPE.venue,
        network: SCOPE.network,
        markets: [{ asset: BTC, venueRef: '0', maxBuyPrice: '150000', minSellPrice: '50000' }],
        sides: ['buy', 'sell'],
        maxOrderNotional: '3000',
        maxTotalNotional: '90000',
        maxLeverage: 3,
        botId: id,
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
      }),
    );
    const engine = new PostgresEngineStore(handle.db);
    const at = new Date();
    const entry = newOrder(randomUUID(), { ...marketBuy('0.02', '101000'), bot: id }, 'native', at);
    const stop = newOrder(randomUUID(), { ...stopSell('0.02', '95000', '94000'), bot: id }, 'native', at);
    const base = { managedBy: null, origin: 'bot', botId: id, triggeredAt: at } as const;
    await engine.addOrders(ref, SCOPE, [
      { ...base, order: entry, mandateId, leverage: 3 },
      { ...base, order: stop, parentId: entry.id, mandateId },
    ]);
    await engine.saveOrders(ref, [entry, stop], { submittedAt: at });
    const fill = {
      id: `fill-${entry.id}`,
      market: BTC,
      side: 'buy' as const,
      size: decimal('0.02'),
      price: decimal('100000'),
      fee: decimal('0.9'),
      at,
      orderId: entry.id,
      venueOrderId: '777',
      kind: 'trade' as const,
      closedPnl: decimal('0'),
    };
    await engine.saveReconciliation(ref, SCOPE, {
      orders: [],
      fills: [{ fill, orderId: entry.id }],
      positions: [],
      funding: [],
      events: [],
    });

    const data = await store.liveData(ref, SCOPE, { botId: id, market: BTC, since: startedAt });
    expect(data.fills.map((f) => f.id)).toEqual([fill.id]);
    expect(data.orders.get(entry.id)).toEqual({ origin: 'bot', type: 'market', trigger: null, manager: null });
    expect(data.mandate?.mandate).toMatchObject({ id: mandateId, sides: ['buy', 'sell'], maxLeverage: 3 });
    // Only the entry counts: 0.02 at its worst price.
    expect(Number(data.mandate?.used)).toBe(2020);
    // Fills from before the bot started are not its.
    const later = await store.liveData(ref, SCOPE, { botId: id, market: BTC, since: new Date(Date.now() + 60_000) });
    expect(later.fills).toEqual([]);

    const notice = { stage: 'paused' as const, strategy: 'Trend following', market: 'BTC', reason: 'flatten' };
    await store.pause(ref, id, 'The wallet is being flattened', notice);
    expect((await store.bots(ref, HYPERLIQUID)).find((b) => b.id === id)).toMatchObject({
      status: 'paused',
      mode: 'live',
    });

    await store.stop(ref, id, 'Stopped by the user', { ...notice, stage: 'stopped' });
    // A stopped live bot is still read until the engine finished stopping it.
    expect((await store.bots(ref, HYPERLIQUID)).map((b) => b.id)).toEqual([id]);
    expect((await store.liveData(ref, SCOPE, { botId: id, market: BTC, since: startedAt })).mandate).toBeNull();
    await store.save(ref, id, { state: { finished: true }, trades: [], events: [], equity: null, news: [] });
    expect(await store.bots(ref, HYPERLIQUID)).toEqual([]);

    // The alerts go to the workspace's members: this one has none, so the calls only have to succeed.
    const events = await withTenant(handle.db, ref, (tx) =>
      tx.select().from(schema.botEvents).where(eq(schema.botEvents.botId, id)),
    );
    expect(events.map((e) => e.kind).sort((x, y) => x.localeCompare(y))).toEqual(['paused', 'stopped']);
  });

  it('says once that the version of a bot was retired, even while it is paused', async () => {
    const owner = createDatabase({ connectionString: inject('ownerUrl') });
    await owner.db
      .insert(schema.strategyVersions)
      .values({ strategy: 'retired-one', version: 1, stage: 'retired', retiredAt: new Date() });
    await owner.close();
    const id = await insertBot();
    const other = await insertBot();
    await withTenant(handle.db, ref, (tx) =>
      tx.insert(schema.bots).values({
        tenantId: ref.tenantId,
        walletId: ref.walletId,
        strategy: 'retired-one',
        version: 1,
        market: BTC,
        params: PARAMS,
        mode: 'paper',
        status: 'paused',
      }),
    );
    const untold = async () => (await store.bots(ref, HYPERLIQUID)).filter((b) => b.retiredUntold);
    const [bot, ...rest] = await untold();
    expect(rest).toEqual([]);
    expect(bot).toMatchObject({ strategy: 'retired-one', status: 'paused' });
    const notice = { stage: 'retired' as const, strategy: 'Retired v1', market: 'BTC', reason: 'retired' };
    await store.retired(ref, bot?.id ?? '', 'This version of the strategy was retired', notice);
    expect(await untold()).toEqual([]);
    for (const each of [id, other, bot?.id ?? '']) await store.stop(ref, each, 'done', null);
  });
});
