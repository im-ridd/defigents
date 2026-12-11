import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, inject } from 'vitest';
import { createDatabase, type Database, type DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { databaseError } from '../src/errors.ts';
import { memberships, tenants, users, wallets } from '../src/schema/index.ts';

/** Connection as the application role: RLS applies. */
export function appDatabase(maxConnections = 5): DatabaseHandle {
  return createDatabase({ connectionString: inject('appUrl'), maxConnections });
}

/** Connection as the signer's own role (ADR 0039): only managed_keys and signer_platform. */
export function signerDatabase(): DatabaseHandle {
  return createDatabase({ connectionString: inject('signerUrl'), maxConnections: 2 });
}

/** Connection as the owner (superuser in the test container): bypasses RLS, used only to inspect or tamper. */
export async function ownerClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: inject('ownerUrl') });
  await client.connect();
  return client;
}

export interface Workspace {
  tenantId: string;
  userId: string;
}

/** Creates a tenant with its owner user, exactly as the sign-up flow will. */
export async function createWorkspace(db: Database, name: string): Promise<Workspace> {
  const ws = { tenantId: randomUUID(), userId: randomUUID() };
  await withTenant(db, ws, async (tx) => {
    await tx.insert(tenants).values({ id: ws.tenantId, name });
    await tx.insert(users).values({ id: ws.userId, displayName: `${name} owner` });
    await tx.insert(memberships).values({ tenantId: ws.tenantId, userId: ws.userId, role: 'owner' });
  });
  return ws;
}

export async function addWallet(db: Database, ws: Workspace, address: string): Promise<string> {
  return withTenant(db, ws, async (tx) => {
    const [row] = await tx
      .insert(wallets)
      .values({ tenantId: ws.tenantId, namespace: 'eip155', address, label: 'test' })
      .returning({ id: wallets.id });
    if (!row) throw new Error('wallet not inserted');
    return row.id;
  });
}

/**
 * Asserts that a database operation is refused by PostgreSQL itself (not by some other failure),
 * matching the original error message and, optionally, the SQLSTATE code.
 */
export async function expectDbRefusal(operation: Promise<unknown>, message: RegExp, code?: string): Promise<void> {
  const error = await operation.then(
    () => undefined,
    (e: unknown) => e,
  );
  const info = databaseError(error);
  expect(info, 'the operation should have been refused by the database').toBeDefined();
  expect(info?.message).toMatch(message);
  if (code !== undefined) expect(info?.code).toBe(code);
}

export function randomAddress(): string {
  return `0x${randomUUID().replaceAll('-', '')}${'0'.repeat(8)}`;
}
