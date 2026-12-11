import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { agentsActivations, managedKeys, managedWallets, signerPlatform, wallets } from '../src/schema/index.ts';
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
    for (const table of ['managed_wallets', 'tenants', 'wallets', 'audit_log', 'sessions']) {
      await expectDbRefusal(signer.db.execute(sql.raw(`SELECT 1 FROM ${table} LIMIT 1`)), /permission denied/, '42501');
    }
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
