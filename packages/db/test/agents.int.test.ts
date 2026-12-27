import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import {
  agentOperations,
  agentsActivations,
  archAccounts,
  managedKeys,
  managedWallets,
  signerPlatform,
  swapOrders,
  tradeMandates,
  venueKeys,
  venueNonces,
  venueSignatures,
  wallets,
  withdrawalAddresses,
} from '../src/schema/index.ts';
import {
  addWallet,
  appDatabase,
  createWorkspace,
  expectDbRefusal,
  ownerClient,
  signerDatabase,
  type Workspace,
} from './helpers.ts';

let app: DatabaseHandle;
let signer: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;

// Distinct fake addresses per wallet: the (tenant, address) pairs are unique.
let counter = 0;
const evm = (): string => `0x${(++counter).toString(16).padStart(40, '0')}`;

async function addManagedWallet(ws: Workspace, state: 'pending' | 'active' = 'pending'): Promise<string> {
  return withTenant(app.db, ws, async (tx) => {
    const [row] = await tx
      .insert(managedWallets)
      .values({
        tenantId: ws.tenantId,
        name: 'Farming',
        goal: 'airdrops',
        origin: 'created',
        state,
        evmAddress: evm(),
        confirmedAt: state === 'active' ? new Date() : null,
      })
      .returning({ id: managedWallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
}

beforeAll(async () => {
  app = appDatabase();
  signer = signerDatabase();
  alice = await createWorkspace(app.db, 'Alice agents');
  bob = await createWorkspace(app.db, 'Bob agents');
});

afterAll(async () => {
  await app.close();
  await signer.close();
});

describe('managed wallets for the app role', () => {
  it('stay inside their workspace', async () => {
    const id = await addManagedWallet(alice);
    const seenByBob = await withTenant(app.db, bob, (tx) =>
      tx.select().from(managedWallets).where(eq(managedWallets.id, id)),
    );
    expect(seenByBob).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) =>
        tx.insert(managedWallets).values({
          tenantId: alice.tenantId,
          name: 'Sneaky',
          goal: 'other',
          origin: 'imported',
          evmAddress: evm(),
        }),
      ),
      /row-level security/,
      '42501',
    );
  });

  it('need an address and a confirmation date once active, and a known goal', async () => {
    const insert = (values: Partial<typeof managedWallets.$inferInsert>) =>
      withTenant(app.db, alice, (tx) =>
        tx.insert(managedWallets).values({
          tenantId: alice.tenantId,
          name: 'Bad',
          goal: 'trading',
          origin: 'created',
          evmAddress: evm(),
          ...values,
        }),
      );
    await expectDbRefusal(
      insert({ evmAddress: null, state: 'active', confirmedAt: new Date() }),
      /managed_wallets_address/,
      '23514',
    );
    await expectDbRefusal(insert({ goal: 'gambling' }), /managed_wallets_goal/, '23514');
    await expectDbRefusal(insert({ state: 'active' }), /managed_wallets_confirmed/, '23514');
    await expectDbRefusal(insert({ name: '' }), /managed_wallets_name/, '23514');
  });

  it('cannot hold the same address twice in a workspace', async () => {
    const address = evm();
    const insert = () =>
      withTenant(app.db, alice, (tx) =>
        tx.insert(managedWallets).values({
          tenantId: alice.tenantId,
          name: 'Twin',
          goal: 'other',
          origin: 'imported',
          evmAddress: address,
        }),
      );
    await insert();
    await expectDbRefusal(insert(), /managed_wallets_evm_idx/, '23505');
  });

  it('record the Agents activation per workspace', async () => {
    await withTenant(app.db, alice, (tx) =>
      tx.insert(agentsActivations).values({ tenantId: alice.tenantId, noticeVersion: 1, activatedBy: alice.userId }),
    );
    const seenByBob = await withTenant(app.db, bob, (tx) => tx.select().from(agentsActivations));
    expect(seenByBob).toEqual([]);
  });

  it('never reach the sealed keys or the platform record', async () => {
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.select().from(managedKeys)),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(app.db.select().from(signerPlatform), /permission denied/, '42501');
  });
});

describe('the signer role', () => {
  it("loses a wallet's key together with the wallet", async () => {
    const walletId = await addManagedWallet(alice);
    await signer.db.insert(managedKeys).values({ tenantId: alice.tenantId, walletId, dek: 'dek', secret: 'secret' });
    await withTenant(app.db, alice, (tx) => tx.delete(managedWallets).where(eq(managedWallets.id, walletId)));
    expect(await signer.db.select().from(managedKeys).where(eq(managedKeys.walletId, walletId))).toEqual([]);
  });

  it('cannot attach a key to a wallet of another workspace', async () => {
    const walletId = await addManagedWallet(alice);
    await expectDbRefusal(
      signer.db.insert(managedKeys).values({ tenantId: bob.tenantId, walletId, dek: 'd', secret: 's' }),
      /managed_keys_wallet_fk/,
      '23503',
    );
  });

  it('sees nothing else of the database', async () => {
    for (const table of ['tenants', 'wallets', 'audit_log', 'sessions']) {
      await expectDbRefusal(signer.db.execute(sql.raw(`SELECT 1 FROM ${table} LIMIT 1`)), /permission denied/, '42501');
    }
    // Of the managed wallets only what it checks before signing (Agents 2), never their names.
    await expectDbRefusal(signer.db.execute(sql.raw(`SELECT name FROM managed_wallets`)), /permission denied/, '42501');
    await expectDbRefusal(
      signer.db.execute(sql.raw(`UPDATE managed_wallets SET paused_at = NULL`)),
      /permission denied/,
      '42501',
    );
  });
});

async function linkedWallet(ws: Workspace, managedId: string, address: string): Promise<string> {
  return withTenant(app.db, ws, async (tx) => {
    const [row] = await tx
      .insert(wallets)
      .values({
        tenantId: ws.tenantId,
        namespace: 'eip155',
        address,
        label: 'Farming',
        kind: 'execution',
        managedWalletId: managedId,
      })
      .returning({ id: wallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
}

describe('read wallets of a managed wallet (1b)', () => {
  it('link only to a managed wallet of their own workspace, as execution wallets', async () => {
    const managedId = await addManagedWallet(alice, 'active');
    await expectDbRefusal(linkedWallet(bob, managedId, evm()), /wallets_managed_wallet_fk/, '23503');
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(wallets).values({
          tenantId: alice.tenantId,
          namespace: 'eip155',
          address: evm(),
          label: 'x',
          managedWalletId: managedId,
        }),
      ),
      /wallets_managed_kind/,
      '23514',
    );
  });

  it('keep their row and history when the managed wallet goes, only the link is cleared', async () => {
    const managedId = await addManagedWallet(alice, 'active');
    const walletId = await linkedWallet(alice, managedId, evm());
    await withTenant(app.db, alice, async (tx) => {
      await tx
        .update(wallets)
        .set({ kind: 'read-only', managedWalletId: null })
        .where(eq(wallets.managedWalletId, managedId));
      await tx.delete(managedWallets).where(eq(managedWallets.id, managedId));
    });
    const [row] = await withTenant(app.db, alice, (tx) => tx.select().from(wallets).where(eq(wallets.id, walletId)));
    expect(row).toMatchObject({ tenantId: alice.tenantId, kind: 'read-only', managedWalletId: null });
  });

  it('are created for the managed wallets already active by the migration, adopting a followed address', async () => {
    const migration = readFileSync(
      new URL('../migrations/0100_wallets_managed_link_security.sql', import.meta.url),
      'utf8',
    );
    const backfill = migration.slice(migration.indexOf('INSERT INTO wallets'));
    const fresh = await addManagedWallet(alice, 'active');
    const adopted = await addManagedWallet(alice, 'active');
    const pending = await addManagedWallet(alice, 'pending');
    const [adoptedRow] = await withTenant(app.db, alice, (tx) =>
      tx.select().from(managedWallets).where(eq(managedWallets.id, adopted)),
    );
    const followed = await addWallet(app.db, alice, (adoptedRow?.evmAddress ?? '').toLowerCase());

    const owner = await ownerClient();
    try {
      await owner.query(backfill);
    } finally {
      await owner.end();
    }

    const linked = await withTenant(app.db, alice, (tx) =>
      tx
        .select({ id: wallets.id, managedWalletId: wallets.managedWalletId, kind: wallets.kind, label: wallets.label })
        .from(wallets)
        .where(
          and(
            sql`${wallets.managedWalletId} IN (${sql.join(
              [fresh, adopted, pending].map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`,
          ),
        ),
    );
    expect(linked.filter((w) => w.managedWalletId === fresh)).toEqual([
      expect.objectContaining({ kind: 'execution', label: 'Farming' }),
    ]);
    // The followed address joined its Agents wallet: same row, so its history stays.
    expect(linked.filter((w) => w.managedWalletId === adopted)).toEqual([
      { id: followed, managedWalletId: adopted, kind: 'execution', label: 'test' },
    ]);
    expect(linked.filter((w) => w.managedWalletId === pending)).toEqual([]);
  });
});

describe('the address book of withdrawals (Agents 2)', () => {
  const book = (ws: Workspace) =>
    withTenant(app.db, ws, (tx) =>
      tx
        .select({ address: withdrawalAddresses.address, activeFrom: withdrawalAddresses.activeFrom })
        .from(withdrawalAddresses),
    );

  it('waits 24 hours for a new address, whatever the insert says', async () => {
    const address = evm();
    const before = Date.now();
    await withTenant(app.db, alice, (tx) =>
      tx.insert(withdrawalAddresses).values({
        tenantId: alice.tenantId,
        family: 'eip155',
        address,
        label: 'Ledger',
        activeFrom: new Date(0),
      }),
    );
    const entry = (await book(alice)).find((e) => e.address === address);
    expect(entry?.activeFrom.getTime()).toBeGreaterThanOrEqual(before + 24 * 3_600_000 - 60_000);
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx
          .update(withdrawalAddresses)
          .set({ activeFrom: new Date(0) })
          .where(eq(withdrawalAddresses.address, address)),
      ),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(withdrawalAddresses).set({ address: evm() }).where(eq(withdrawalAddresses.address, address)),
      ),
      /permission denied/,
      '42501',
    );
  });

  it('takes in a read-only wallet added to the workspace, under the same wait, and stays in its workspace', async () => {
    const address = evm();
    await addWallet(app.db, alice, address);
    const entry = (await book(alice)).find((e) => e.address === address);
    expect(entry?.activeFrom.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect((await book(bob)).map((e) => e.address)).not.toContain(address);
    // The read wallet of a managed wallet is no withdrawal address: the signer knows its own keys.
    const linked = evm();
    await linkedWallet(alice, await addManagedWallet(alice, 'active'), linked);
    expect((await book(alice)).map((e) => e.address)).not.toContain(linked);
  });

  it('takes in the wallets already followed by the migration, active at once', async () => {
    const migration = readFileSync(
      new URL('../migrations/0103_withdrawal_addresses_security.sql', import.meta.url),
      'utf8',
    );
    const start = migration.indexOf('INSERT INTO withdrawal_addresses');
    const backfill = migration.slice(start, migration.indexOf('--> statement-breakpoint', start));
    const address = evm();
    await addWallet(app.db, alice, address);
    const owner = await ownerClient();
    try {
      // As if the wallet had been followed before the address book (and its trigger) existed.
      await owner.query('BEGIN');
      await owner.query('DELETE FROM withdrawal_addresses WHERE address = $1', [address]);
      await owner.query('ALTER TABLE withdrawal_addresses DISABLE TRIGGER withdrawal_addresses_wait');
      await owner.query(backfill);
      await owner.query('ALTER TABLE withdrawal_addresses ENABLE TRIGGER withdrawal_addresses_wait');
      await owner.query('COMMIT');
    } finally {
      await owner.end();
    }
    const entry = (await book(alice)).find((e) => e.address === address);
    expect(entry?.activeFrom.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it('is read by the signer, with the pauses, for every workspace', async () => {
    const address = evm();
    await addWallet(app.db, bob, address);
    const managedId = await addManagedWallet(bob, 'active');
    await withTenant(app.db, bob, (tx) =>
      tx.update(managedWallets).set({ pausedAt: new Date() }).where(eq(managedWallets.id, managedId)),
    );
    const seen = await signer.db
      .select({ tenantId: withdrawalAddresses.tenantId, activeFrom: withdrawalAddresses.activeFrom })
      .from(withdrawalAddresses)
      .where(eq(withdrawalAddresses.address, address));
    expect(seen).toHaveLength(1);
    const [paused] = await signer.db
      .select({ pausedAt: managedWallets.pausedAt })
      .from(managedWallets)
      .where(eq(managedWallets.id, managedId));
    expect(paused?.pausedAt).not.toBeNull();
    await signer.db.select({ pausedAt: agentsActivations.pausedAt }).from(agentsActivations);
    await expectDbRefusal(
      signer.db.delete(withdrawalAddresses).where(eq(withdrawalAddresses.address, address)),
      /permission denied/,
      '42501',
    );
  });
});

describe('the operations of managed wallets (Agents 2)', () => {
  const transfer = (ws: Workspace, walletId: string) => ({
    tenantId: ws.tenantId,
    walletId,
    chainId: 'eip155:42161',
    assetId: 'eip155:42161/slip44:60',
    destination: evm(),
  });

  it('hold a wallet while one is prepared, and move only through their states', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const [first] = await withTenant(app.db, alice, (tx) =>
      tx.insert(agentOperations).values(transfer(alice, walletId)).returning(),
    );
    if (!first) throw new Error('operation not inserted');
    // A second transfer of the same wallet waits for the first: they would share a nonce.
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(agentOperations).values(transfer(alice, walletId))),
      /agent_operations_preparing_idx/,
      '23505',
    );
    // Sent means a transaction hash exists.
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(agentOperations).set({ status: 'sent' }).where(eq(agentOperations.id, first.id)),
      ),
      /agent_operations_sent/,
      '23514',
    );
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(agentOperations)
        .set({ status: 'sent', txHash: '0xabc', amount: '5', fee: '1', sentAt: new Date() })
        .where(eq(agentOperations.id, first.id)),
    );
    await withTenant(app.db, alice, (tx) => tx.insert(agentOperations).values(transfer(alice, walletId)));
    for (const change of ['destination', 'chain_id', 'created_by']) {
      await expectDbRefusal(
        withTenant(app.db, alice, (tx) =>
          tx.execute(sql.raw(`UPDATE agent_operations SET ${change} = NULL WHERE id = '${first.id}'`)),
        ),
        /permission denied/,
        '42501',
      );
    }
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(agentOperations).where(eq(agentOperations.id, first.id))),
      /permission denied/,
      '42501',
    );
  });

  it('hold venue deposits and withdrawals; only a withdrawal is final without a hash (Agents 3-5)', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const [withdrawal] = await withTenant(app.db, alice, (tx) =>
      tx
        .insert(agentOperations)
        .values({ ...transfer(alice, walletId), kind: 'venue-withdraw' })
        .returning(),
    );
    if (!withdrawal) throw new Error('operation not inserted');
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(agentOperations)
        .set({ status: 'confirmed', amount: '5000000', finishedAt: new Date() })
        .where(eq(agentOperations.id, withdrawal.id)),
    );
    const [deposit] = await withTenant(app.db, alice, (tx) =>
      tx
        .insert(agentOperations)
        .values({ ...transfer(alice, walletId), kind: 'venue-deposit' })
        .returning(),
    );
    if (!deposit) throw new Error('operation not inserted');
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(agentOperations).set({ status: 'sent' }).where(eq(agentOperations.id, deposit.id)),
      ),
      /agent_operations_sent/,
      '23514',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(agentOperations).values({ ...transfer(alice, walletId), kind: 'venue-swap' }),
      ),
      /agent_operations_kind/,
      '23514',
    );
  });

  it('stay inside their workspace and out of the signer', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    await withTenant(app.db, alice, (tx) => tx.insert(agentOperations).values(transfer(alice, walletId)));
    const seenByBob = await withTenant(app.db, bob, (tx) =>
      tx.select().from(agentOperations).where(eq(agentOperations.walletId, walletId)),
    );
    expect(seenByBob).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(agentOperations).values(transfer(alice, walletId))),
      /row-level security/,
    );
    await expectDbRefusal(signer.db.execute(sql.raw('SELECT 1 FROM agent_operations')), /permission denied/, '42501');
  });
});

describe('mandates and the trading tables (Agents 3)', () => {
  const mandate = (ws: Workspace, walletId: string): typeof tradeMandates.$inferInsert => ({
    tenantId: ws.tenantId,
    walletId,
    venue: 'venue:hyperliquid',
    network: 'mainnet',
    markets: [{ asset: 'venue:hyperliquid/perp:BTC', venueRef: '0', maxBuyPrice: null, minSellPrice: '90000' }],
    sides: ['buy', 'sell'],
    maxOrderNotional: '100',
    maxTotalNotional: '300',
    maxLeverage: 3,
    expiresAt: new Date(Date.now() + 3_600_000),
  });

  it('are written by the app inside its workspace, and only revoked afterwards', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const [row] = await withTenant(app.db, alice, (tx) =>
      tx.insert(tradeMandates).values(mandate(alice, walletId)).returning({ id: tradeMandates.id }),
    );
    const id = row?.id ?? '';
    expect(
      await withTenant(app.db, bob, (tx) => tx.select().from(tradeMandates).where(eq(tradeMandates.id, id))),
    ).toEqual([]);
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) => tx.insert(tradeMandates).values(mandate(alice, walletId))),
      /row-level security/,
    );
    await withTenant(app.db, alice, (tx) =>
      tx.update(tradeMandates).set({ revokedAt: new Date() }).where(eq(tradeMandates.id, id)),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.update(tradeMandates).set({ maxTotalNotional: '1000000' }).where(eq(tradeMandates.id, id)),
      ),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.delete(tradeMandates).where(eq(tradeMandates.id, id))),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(tradeMandates).values({ ...mandate(alice, walletId), maxTotalNotional: '50' }),
      ),
      /trade_mandates_orders/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(tradeMandates).values({ ...mandate(alice, walletId), sides: ['hold'] }),
      ),
      /trade_mandates_orders/,
    );
    // A swap mandate (3-8a) names what it sells and buys, and nothing of an order mandate.
    const swap = {
      tenantId: alice.tenantId,
      walletId,
      kind: 'swap',
      venue: 'eip155:42161',
      network: 'mainnet',
      sellAsset: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      buyAsset: 'eip155:42161/slip44:60',
      maxSell: '300000000',
      minBuy: '90000000000000000',
      expiresAt: new Date(Date.now() + 600_000),
    };
    await withTenant(app.db, alice, (tx) => tx.insert(tradeMandates).values(swap));
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(tradeMandates).values({ ...swap, maxLeverage: 3 })),
      /trade_mandates_swap/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(tradeMandates).values({ ...swap, buyAsset: swap.sellAsset })),
      /trade_mandates_swap/,
    );
    const seen = await signer.db.execute(sql.raw(`SELECT max_total_notional FROM trade_mandates WHERE id = '${id}'`));
    expect(seen.rows).toHaveLength(1);
    await expectDbRefusal(
      signer.db.execute(sql.raw('SELECT created_by FROM trade_mandates')),
      /permission denied/,
      '42501',
    );
  });

  it("keep the signer's trading tables away from the app role", async () => {
    for (const table of [venueKeys, venueNonces, venueSignatures]) {
      await expectDbRefusal(
        withTenant(app.db, alice, (tx) => tx.select().from(table)),
        /permission denied/,
        '42501',
      );
    }
    await expectDbRefusal(signer.db.execute(sql.raw('DELETE FROM venue_signatures')), /permission denied/, '42501');
  });

  it("lose a wallet's trading keys and signatures together with the wallet", async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const venue = { tenantId: alice.tenantId, walletId, venue: 'venue:hyperliquid', network: 'mainnet' };
    await signer.db.insert(venueKeys).values({ ...venue, address: evm(), dek: 'd', secret: 's' });
    await signer.db.insert(venueSignatures).values({ ...venue, purpose: 'venue-agent' });
    await expectDbRefusal(
      signer.db.insert(venueKeys).values({ ...venue, address: evm(), dek: 'd', secret: 's' }),
      /venue_keys_active_idx/,
      '23505',
    );
    const waiting = { ...venue, dek: 'd', secret: 's', state: 'pending' };
    await signer.db.insert(venueKeys).values({ ...waiting, address: evm() });
    await expectDbRefusal(
      signer.db.insert(venueKeys).values({ ...waiting, address: evm() }),
      /venue_keys_pending_idx/,
      '23505',
    );
    await withTenant(app.db, alice, (tx) => tx.delete(managedWallets).where(eq(managedWallets.id, walletId)));
    expect(await signer.db.select().from(venueKeys).where(eq(venueKeys.walletId, walletId))).toEqual([]);
    expect(await signer.db.select().from(venueSignatures).where(eq(venueSignatures.walletId, walletId))).toEqual([]);
  });

  it('keep swaps inside their workspace: what was asked never changes, only its progress (3-8b)', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const swap = {
      tenantId: alice.tenantId,
      walletId,
      chain: 'eip155:42161',
      sellAsset: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      buyAsset: 'eip155:42161/slip44:60',
      sellAmount: '100000000',
      minBuy: '30000000000000000',
      quotedBuy: '30150000000000000',
      slippageBps: 50,
      expiresAt: new Date(Date.now() + 600_000),
    };
    const [row] = await withTenant(app.db, alice, (tx) =>
      tx.insert(swapOrders).values(swap).returning({ id: swapOrders.id }),
    );
    const id = row?.id ?? '';
    expect(await withTenant(app.db, bob, (tx) => tx.select().from(swapOrders))).toEqual([]);
    await withTenant(app.db, alice, (tx) =>
      tx.update(swapOrders).set({ status: 'sent', txHash: '0xabc', sentAt: new Date() }).where(eq(swapOrders.id, id)),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(swapOrders).set({ minBuy: '1' }).where(eq(swapOrders.id, id))),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(swapOrders).values({ ...swap, quotedBuy: '1' })),
      /swap_orders_amounts/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(swapOrders).set({ status: 'done' }).where(eq(swapOrders.id, id))),
      /swap_orders_status/,
    );
    await expectDbRefusal(signer.db.execute(sql.raw('SELECT id FROM swap_orders')), /permission denied/, '42501');
  });

  it('arm synthetic swap orders with their prices, which only the API writes (3-9)', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    const order = {
      tenantId: alice.tenantId,
      walletId,
      chain: 'eip155:42161',
      sellAsset: 'eip155:42161/slip44:60',
      buyAsset: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      sellAmount: '100000000000000000',
      minBuy: '298500000',
      quotedBuy: '300000000',
      slippageBps: 50,
      status: 'armed',
      kind: 'stop-loss',
      triggerPrice: '3000',
      worstPrice: '2985',
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    const [row] = await withTenant(app.db, alice, (tx) =>
      tx.insert(swapOrders).values(order).returning({ id: swapOrders.id }),
    );
    const id = row?.id ?? '';
    await withTenant(app.db, alice, (tx) =>
      tx
        .update(swapOrders)
        .set({ status: 'pending', triggeredAt: new Date(), triggeredPrice: '2999.5', missedAt: new Date() })
        .where(eq(swapOrders.id, id)),
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(swapOrders).set({ worstPrice: '1' }).where(eq(swapOrders.id, id))),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(swapOrders).values({ ...order, triggerPrice: null })),
      /swap_orders_trigger/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) =>
        tx.insert(swapOrders).values({ ...order, kind: 'market', triggerPrice: null, worstPrice: null }),
      ),
      /swap_orders_trigger/,
    );
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.insert(swapOrders).values({ ...order, kind: 'trailing' })),
      /swap_orders_kind/,
    );
  });
});

describe('accounts on Arch', () => {
  const account = {
    address: 'ab'.repeat(32),
    evmDepositAddress: `0x${'1'.repeat(40)}`,
    solanaDepositAddress: 'So11111111111111111111111111111111111111112',
  };

  it('are seen by their workspace only, and never change once written', async () => {
    const walletId = await addManagedWallet(alice, 'active');
    await withTenant(app.db, alice, (tx) =>
      tx.insert(archAccounts).values({ ...account, tenantId: alice.tenantId, walletId }),
    );
    const seen = (ws: Workspace) => withTenant(app.db, ws, (tx) => tx.select().from(archAccounts));
    expect(await seen(alice)).toMatchObject([{ walletId, address: account.address }]);
    expect(await seen(bob)).toEqual([]);
    const other = { evmDepositAddress: `0x${'2'.repeat(40)}` };
    await expectDbRefusal(
      withTenant(app.db, alice, (tx) => tx.update(archAccounts).set(other)),
      /permission denied/,
    );
    await expectDbRefusal(
      withTenant(app.db, bob, (tx) =>
        tx.insert(archAccounts).values({ ...account, tenantId: alice.tenantId, walletId }),
      ),
      /row-level security/,
    );
  });
});
