import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { claimEngineLeases, releaseEngineLeases } from '../src/engine.ts';
import {
  liquidationGuards,
  managedWallets,
  tradeEvents,
  tradeFills,
  tradeFlattens,
  tradeOrders,
  tradePositions,
} from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient, type Workspace } from './helpers.ts';

let app: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;

let counter = 0;
const evm = (): string => `0x${(0xe0000 + ++counter).toString(16).padStart(40, '0')}`;

async function addManagedWallet(
  ws: Workspace,
  state: 'pending' | 'active' = 'active',
  addresses: { evmAddress?: string | null; solanaAddress?: string | null } = {},
): Promise<string> {
  return withTenant(app.db, ws, async (tx) => {
    const [row] = await tx
      .insert(managedWallets)
      .values({
        tenantId: ws.tenantId,
        name: 'Trading',
        goal: 'trading',
        origin: 'created',
        state,
        evmAddress: state === 'active' ? evm() : null,
        confirmedAt: state === 'active' ? new Date() : null,
        ...addresses,
      })
      .returning({ id: managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
}

const BTC = 'venue:hyperliquid/perp:BTC';

function order(ws: Workspace, walletId: string, extra: Partial<typeof tradeOrders.$inferInsert> = {}) {
  return {
    id: randomUUID(),
    tenantId: ws.tenantId,
    walletId,
    venue: 'venue:hyperliquid',
    network: 'mainnet',
    market: BTC,
    side: 'buy',
    size: '0.001',
    orderType: { kind: 'limit', price: '90000', timeInForce: 'gtc' },
    execution: 'native',
    ...extra,
  };
}

beforeAll(async () => {
  app = appDatabase();
  alice = await createWorkspace(app.db, 'Alice engine');
  bob = await createWorkspace(app.db, 'Bob engine');
});

afterAll(async () => {
  await app.close();
});

describe('orders, fills and positions of the engine (Agents 3-6a)', () => {
  it('stay inside their workspace', async () => {
    const wallet = await addManagedWallet(alice);
    const placed = order(alice, wallet);
    await withTenant(app.db, alice, (tx) => tx.insert(tradeOrders).values(placed));
    const seen = await withTenant(app.db, bob, (tx) =>
      tx.select().from(tradeOrders).where(eq(tradeOrders.id, placed.id)),
    );
    expect(seen).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(tradeOrders).values(order(alice, wallet))),
      /row-level security/,
    );
  });

  it('move only through their state: what an order asks for never changes once written', async () => {
    const wallet = await addManagedWallet(alice);
    const placed = order(alice, wallet);
    await withTenant(app.db, alice, (tx) => tx.insert(tradeOrders).values(placed));
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(tradeOrders)
        .set({
          status: 'open',
          venueOrderId: '123',
          filled: '0.0005',
          engineState: { best: '100000' },
          answeredAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(tradeOrders.id, placed.id)),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(tradeOrders).set({ size: '5' }).where(eq(tradeOrders.id, placed.id))),
      /permission denied/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(tradeOrders).set({ managedBy: placed.id }).where(eq(tradeOrders.id, placed.id)),
      ),
      /permission denied/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(tradeOrders).set({ filled: '0.002' }).where(eq(tradeOrders.id, placed.id)),
      ),
      /trade_orders_size/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(tradeOrders).where(eq(tradeOrders.id, placed.id))),
      /permission denied/,
    );
  });

  it('keep a fill once, and fills and events are never changed', async () => {
    const wallet = await addManagedWallet(alice);
    const fill = {
      tenantId: alice.tenantId,
      walletId: wallet,
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      fillId: '991',
      venueOrderId: '123',
      market: BTC,
      side: 'buy',
      size: '0.001',
      price: '90000.5',
      fee: '0.0405',
      at: new Date(),
    };
    await withTenant(app.db, alice, async (tx) => {
      await tx.insert(tradeFills).values(fill).onConflictDoNothing();
      await tx.insert(tradeFills).values(fill).onConflictDoNothing();
    });
    const rows = await withTenant(app.db, alice, (tx) =>
      tx.select().from(tradeFills).where(eq(tradeFills.walletId, wallet)),
    );
    expect(rows.map((r) => [r.fillId, r.price, r.kind])).toEqual([['991', '90000.500000000000000000', 'trade']]);
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(tradeFills).set({ fee: '0' }).where(eq(tradeFills.walletId, wallet))),
      /permission denied/,
    );
    await withTenant(app.db, alice, (tx) =>
      tx.insert(tradeEvents).values({
        tenantId: alice.tenantId,
        walletId: wallet,
        venue: 'venue:hyperliquid',
        network: 'mainnet',
        kind: 'foreign-order',
        details: { venueOrderId: '7' },
      }),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(tradeEvents).where(eq(tradeEvents.walletId, wallet))),
      /permission denied/,
    );
  });

  it('hold one row per open market, never a flat one, and go with the wallet', async () => {
    const wallet = await addManagedWallet(alice);
    const position = {
      tenantId: alice.tenantId,
      walletId: wallet,
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      market: BTC,
      size: '-0.002',
      entryPrice: '91000',
    };
    await withTenant(app.db, alice, (tx) => tx.insert(tradePositions).values(position));
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(tradePositions).values({ ...position, size: '0' })),
      /trade_positions/,
    );
    await withTenant(app.db, alice, (tx) => tx.delete(managedWallets).where(eq(managedWallets.id, wallet)));
    const owner = await ownerClient();
    try {
      const { rows } = await owner.query(
        'SELECT count(*)::int AS n FROM trade_positions WHERE managed_wallet_id = $1',
        [wallet],
      );
      expect(rows[0]).toEqual({ n: 0 });
    } finally {
      await owner.end();
    }
  });
});

describe('emergencies (Agents 3-7b)', () => {
  const flatten = (ws: Workspace, walletId: string) => ({
    tenantId: ws.tenantId,
    walletId,
    venue: 'venue:hyperliquid',
    network: 'mainnet',
    scope: 'wallet',
  });

  it('keep one open flatten per wallet and venue, whose request never changes', async () => {
    const wallet = await addManagedWallet(alice);
    const [first] = await withTenant(app.db, alice, (tx) =>
      tx.insert(tradeFlattens).values(flatten(alice, wallet)).returning(),
    );
    const again = await withTenant(app.db, alice, (tx) =>
      tx.insert(tradeFlattens).values(flatten(alice, wallet)).onConflictDoNothing().returning(),
    );
    expect(again).toEqual([]);
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(tradeFlattens)
        .set({ status: 'done', closes: 1, positions: 1, finishedAt: new Date() })
        .where(eq(tradeFlattens.id, first?.id ?? '')),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(tradeFlattens).set({ scope: 'all' }).where(eq(tradeFlattens.walletId, wallet)),
      ),
      /permission denied/,
    );
    // Once the first ended, a new one may start.
    await withTenant(app.db, alice, (tx) => tx.insert(tradeFlattens).values(flatten(alice, wallet)));
    const seen = await withTenant(app.db, bob, (tx) =>
      tx.select().from(tradeFlattens).where(eq(tradeFlattens.walletId, wallet)),
    );
    expect(seen).toEqual([]);
  });

  it('keep the guard thresholds in order, inside the workspace', async () => {
    const wallet = await addManagedWallet(alice);
    const guard = { tenantId: alice.tenantId, walletId: wallet };
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(liquidationGuards).values({ ...guard, alertBps: 400, reduceBps: 500 }),
      ),
      /liquidation_guards_reduce/,
    );
    await withTenant(app.db, alice, (tx) => tx.insert(liquidationGuards).values(guard));
    await withTenant(app.db, alice, (tx) =>
      tx.update(liquidationGuards).set({ enabled: false }).where(eq(liquidationGuards.walletId, wallet)),
    );
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(liquidationGuards).values({ ...guard, walletId: randomUUID() })),
      /row-level security/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(tradeOrders).values(order(alice, wallet, { origin: 'robot' }))),
      /trade_orders_origin/,
    );
    // Only a bot's order names a bot (Agents 4-7).
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(tradeOrders).values(order(alice, wallet, { origin: 'user', botId: randomUUID() })),
      ),
      /trade_orders_bot/,
    );
  });
});

describe('engine leases (Agents 3-6a)', () => {
  it('take a wallet with a Solana address alone too, never one without any (Agents 8-2)', async () => {
    // Solana's clock sysvar: nobody's wallet.
    const solanaAddress = 'SysvarC1ock11111111111111111111111111111111';
    const solana = await addManagedWallet(alice, 'active', { evmAddress: null, solanaAddress });
    const holder = `engine-${randomUUID()}`;
    expect((await claimEngineLeases(app.db, holder, 60)).map((c) => c.walletId)).toContain(solana);
    await releaseEngineLeases(app.db, holder);
  });

  it('give each active managed wallet to one engine at a time, ids only', async () => {
    const mine = [await addManagedWallet(alice), await addManagedWallet(bob)];
    const pending = await addManagedWallet(alice, 'pending');
    const first = `engine-${randomUUID()}`;
    const second = `engine-${randomUUID()}`;

    const claimed = await claimEngineLeases(app.db, first, 60);
    const ids = claimed.map((c) => c.walletId);
    expect(ids).toEqual(expect.arrayContaining(mine));
    expect(ids).not.toContain(pending);
    expect(claimed.find((c) => c.walletId === mine[1])?.tenantId).toBe(bob.tenantId);
    expect(Object.keys(claimed[0] ?? {}).sort((a, b) => a.localeCompare(b))).toEqual(['tenantId', 'walletId']);

    // A second engine gets none of them while the first one renews.
    const other = await claimEngineLeases(app.db, second, 60);
    expect(other.map((c) => c.walletId)).not.toEqual(expect.arrayContaining([mine[0]]));
    expect((await claimEngineLeases(app.db, first, 60)).map((c) => c.walletId)).toEqual(expect.arrayContaining(mine));

    // Released (a clean stop) or expired (a crash): the other engine takes over.
    expect(await releaseEngineLeases(app.db, first)).toBeGreaterThanOrEqual(2);
    expect((await claimEngineLeases(app.db, second, 60)).map((c) => c.walletId)).toEqual(expect.arrayContaining(mine));
    const owner = await ownerClient();
    try {
      await owner.query(`UPDATE engine_leases SET expires_at = now() - interval '1 second' WHERE holder = $1`, [
        second,
      ]);
    } finally {
      await owner.end();
    }
    expect((await claimEngineLeases(app.db, first, 60)).map((c) => c.walletId)).toEqual(expect.arrayContaining(mine));
    await releaseEngineLeases(app.db, first);
    await releaseEngineLeases(app.db, second);
  });

  it('are written only through the functions, and refuse a strange request', async () => {
    await expectDbRefusal(
      app.db.execute(
        sql`INSERT INTO engine_leases (managed_wallet_id, holder, expires_at) VALUES (gen_random_uuid(), 'x', now())`,
      ),
      /permission denied/,
    );
    await expectDbRefusal(claimEngineLeases(app.db, '', 60), /invalid lease request/);
    await expectDbRefusal(claimEngineLeases(app.db, 'engine', 3600), /invalid lease request/);
  });
});
