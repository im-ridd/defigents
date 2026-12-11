import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { agentsActivations, managedKeys, managedWallets, signerPlatform } from '../src/schema/index.ts';
import {
  createSignerPlatform,
  deleteManagedKey,
  insertManagedKey,
  readManagedKey,
  readSignerPlatform,
  rotateSignerPlatform,
} from '../src/signer-keys.ts';
import { appDatabase, createWorkspace, expectDbRefusal, signerDatabase, type Workspace } from './helpers.ts';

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

  it('need an address, a known goal and a confirmation date once active', async () => {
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
    await expectDbRefusal(insert({ evmAddress: null }), /managed_wallets_address/, '23514');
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
  it('creates the platform record once and never overwrites it', async () => {
    const record = { salt: 'salt-1', kdf: { algorithm: 'argon2id' }, checkValue: 'check-1' };
    expect(await createSignerPlatform(signer.db, record)).toBe(true);
    expect(await createSignerPlatform(signer.db, { ...record, salt: 'salt-2' })).toBe(false);
    expect(await readSignerPlatform(signer.db)).toEqual(record);
  });

  it('stores a key only for a wallet of the same workspace, and loses it with the wallet', async () => {
    const walletId = await addManagedWallet(alice);
    await expectDbRefusal(
      insertManagedKey(signer.db, { tenantId: bob.tenantId, walletId, dek: 'd', secret: 's' }),
      /managed_keys_wallet_fk/,
      '23503',
    );
    await insertManagedKey(signer.db, { tenantId: alice.tenantId, walletId, dek: 'dek', secret: 'secret' });
    expect(await readManagedKey(signer.db, alice.tenantId, walletId)).toEqual({ dek: 'dek', secret: 'secret' });
    expect(await readManagedKey(signer.db, bob.tenantId, walletId)).toBeUndefined();

    await withTenant(app.db, alice, (tx) => tx.delete(managedWallets).where(eq(managedWallets.id, walletId)));
    expect(await readManagedKey(signer.db, alice.tenantId, walletId)).toBeUndefined();
  });

  it('deletes a key of a discarded wallet', async () => {
    const walletId = await addManagedWallet(bob);
    await insertManagedKey(signer.db, { tenantId: bob.tenantId, walletId, dek: 'dek', secret: 'secret' });
    expect(await deleteManagedKey(signer.db, alice.tenantId, walletId)).toBe(false);
    expect(await deleteManagedKey(signer.db, bob.tenantId, walletId)).toBe(true);
  });

  it('rewraps every data key with the platform record in one transaction', async () => {
    const first = await addManagedWallet(alice, 'active');
    const second = await addManagedWallet(bob);
    await insertManagedKey(signer.db, { tenantId: alice.tenantId, walletId: first, dek: 'old-a', secret: 'sa' });
    await insertManagedKey(signer.db, { tenantId: bob.tenantId, walletId: second, dek: 'old-b', secret: 'sb' });
    const record = { salt: 'salt-new', kdf: { algorithm: 'argon2id' }, checkValue: 'check-new' };

    await expect(
      rotateSignerPlatform(signer.db, record, () => {
        throw new Error('rewrap failed');
      }),
    ).rejects.toThrow('rewrap failed');
    expect(await readManagedKey(signer.db, alice.tenantId, first)).toEqual({ dek: 'old-a', secret: 'sa' });

    const rotated = await rotateSignerPlatform(signer.db, record, (key) => `new:${key.tenantId}:${key.dek}`);
    expect(rotated).toBeGreaterThanOrEqual(2);
    expect(await readManagedKey(signer.db, alice.tenantId, first)).toEqual({
      dek: `new:${alice.tenantId}:old-a`,
      secret: 'sa',
    });
    expect(await readManagedKey(signer.db, bob.tenantId, second)).toEqual({
      dek: `new:${bob.tenantId}:old-b`,
      secret: 'sb',
    });
    expect(await readSignerPlatform(signer.db)).toEqual(record);
  });

  it('sees nothing else of the database', async () => {
    for (const table of ['managed_wallets', 'tenants', 'wallets', 'audit_log', 'sessions']) {
      await expectDbRefusal(signer.db.execute(sql.raw(`SELECT 1 FROM ${table} LIMIT 1`)), /permission denied/, '42501');
    }
  });
});
