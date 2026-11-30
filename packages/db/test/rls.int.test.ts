import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import { chains, memberships, tenants, users, wallets } from '../src/schema/index.ts';
import { addWallet, appDatabase, createWorkspace, expectDbRefusal, randomAddress, type Workspace } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';

let handle: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;
let bobWalletId: string;

beforeAll(async () => {
  handle = appDatabase();
  alice = await createWorkspace(handle.db, 'Alice');
  bob = await createWorkspace(handle.db, 'Bob');
  await addWallet(handle.db, alice, randomAddress());
  bobWalletId = await addWallet(handle.db, bob, randomAddress());
});

afterAll(async () => {
  await handle.close();
});

describe('tenant isolation (RLS)', () => {
  it('shows only the rows of the current tenant', async () => {
    const rows = await withTenant(handle.db, alice, (tx) => tx.select().from(wallets));
    expect(rows).toHaveLength(1);
    expect(rows.every((r) => r.tenantId === alice.tenantId)).toBe(true);
  });

  it('hides another tenant row even when asked by id', async () => {
    const rows = await withTenant(handle.db, alice, (tx) =>
      tx.select().from(wallets).where(eq(wallets.id, bobWalletId)),
    );
    expect(rows).toHaveLength(0);
  });

  it('shows nothing without a tenant context', async () => {
    expect(await handle.db.select().from(wallets)).toHaveLength(0);
    expect(await handle.db.select().from(tenants)).toHaveLength(0);
    expect(await handle.db.select().from(users)).toHaveLength(0);
  });

  it('refuses to write rows for another tenant', async () => {
    const attempt = withTenant(handle.db, alice, (tx) =>
      tx.insert(wallets).values({ tenantId: bob.tenantId, namespace: 'eip155', address: randomAddress(), label: 'x' }),
    );
    await expectDbRefusal(attempt, /row-level security/, INSUFFICIENT_PRIVILEGE);
  });

  it('refuses to move a row to another tenant', async () => {
    const attempt = withTenant(handle.db, alice, (tx) => tx.update(wallets).set({ tenantId: bob.tenantId }));
    await expectDbRefusal(attempt, /row-level security/, INSUFFICIENT_PRIVILEGE);
  });

  it('cannot update or delete another tenant rows (silently affects zero rows)', async () => {
    const updated = await withTenant(handle.db, alice, (tx) =>
      tx.update(wallets).set({ label: 'hacked' }).where(eq(wallets.id, bobWalletId)).returning(),
    );
    const deleted = await withTenant(handle.db, alice, (tx) =>
      tx.delete(wallets).where(eq(wallets.id, bobWalletId)).returning(),
    );
    expect(updated).toHaveLength(0);
    expect(deleted).toHaveLength(0);
    const stillThere = await withTenant(handle.db, bob, (tx) =>
      tx.select().from(wallets).where(eq(wallets.id, bobWalletId)),
    );
    expect(stillThere[0]?.label).toBe('test');
  });

  it('does not leak the context to the next query on the same pooled connection', async () => {
    const single = appDatabase(1);
    try {
      await withTenant(single.db, alice, (tx) => tx.select().from(wallets));
      expect(await single.db.select().from(wallets)).toHaveLength(0);
    } finally {
      await single.close();
    }
  });
});

describe('user context (before choosing a tenant)', () => {
  it('lists every tenant the user belongs to, and nothing else', async () => {
    // Bob invites Alice into his tenant.
    await withTenant(handle.db, bob, (tx) =>
      tx.insert(memberships).values({ tenantId: bob.tenantId, userId: alice.userId, role: 'viewer' }),
    );
    const visible = await withUser(handle.db, alice.userId, async (tx) => ({
      memberships: await tx.select().from(memberships),
      tenants: await tx.select().from(tenants),
    }));
    expect(new Set(visible.memberships.map((m) => m.tenantId))).toEqual(new Set([alice.tenantId, bob.tenantId]));
    expect(visible.memberships).toHaveLength(2);
    expect(visible.tenants).toHaveLength(2);
    expect(visible.memberships.every((m) => m.userId === alice.userId)).toBe(true);
  });

  it('a stranger sees no tenant', async () => {
    const stranger = randomUUID();
    const rows = await withUser(handle.db, stranger, (tx) => tx.select().from(tenants));
    expect(rows).toHaveLength(0);
  });
});

describe('global tables', () => {
  it('are readable by the application role', async () => {
    const rows = await handle.db.select().from(chains);
    expect(rows.map((c) => c.id)).toContain('eip155:42161');
  });

  it('are not writable by the application role', async () => {
    const attempt = handle.db.insert(chains).values({ id: 'eip155:999999', name: 'Fake', family: 'evm' });
    await expectDbRefusal(attempt, /permission denied for table chains/, INSUFFICIENT_PRIVILEGE);
  });
});
