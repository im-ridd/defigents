import { asc } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit, verifyAuditChain } from '../src/audit.ts';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { auditLog } from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient, type Workspace } from './helpers.ts';

let handle: DatabaseHandle;
let owner: pg.Client;

beforeAll(async () => {
  handle = appDatabase(10);
  owner = await ownerClient();
});

afterAll(async () => {
  await handle.close();
  await owner.end();
});

async function record(ws: Workspace, action: string): Promise<void> {
  await withTenant(handle.db, ws, (tx) =>
    recordAudit(tx, ws, { action, target: 'eip155:42161:0xabc', data: { n: action } }),
  );
}

async function verify(ws: Workspace): Promise<bigint | undefined> {
  return withTenant(handle.db, ws, (tx) => verifyAuditChain(tx, ws.tenantId));
}

describe('audit log', () => {
  it('builds a gapless hash chain per tenant', async () => {
    const ws = await createWorkspace(handle.db, 'Audit chain');
    for (const action of ['wallet.added', 'policy.updated', 'signer.unlocked']) await record(ws, action);

    const rows = await withTenant(handle.db, ws, (tx) => tx.select().from(auditLog).orderBy(asc(auditLog.seq)));
    expect(rows.map((r) => r.seq)).toEqual([1n, 2n, 3n]);
    expect(rows[0]?.prevHash).toBeNull();
    expect(rows[1]?.prevHash).toBe(rows[0]?.hash);
    expect(rows[2]?.prevHash).toBe(rows[1]?.hash);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash) && r.actorUserId === ws.userId)).toBe(true);
    expect(await verify(ws)).toBeUndefined();
  });

  it('keeps independent chains for different tenants', async () => {
    const a = await createWorkspace(handle.db, 'Audit A');
    const b = await createWorkspace(handle.db, 'Audit B');
    await record(a, 'a.1');
    await record(b, 'b.1');
    await record(a, 'a.2');
    const seqs = await withTenant(handle.db, b, (tx) => tx.select({ seq: auditLog.seq }).from(auditLog));
    expect(seqs).toEqual([{ seq: 1n }]);
    expect(await verify(a)).toBeUndefined();
  });

  it('stays consistent under concurrent writers of the same tenant', async () => {
    const ws = await createWorkspace(handle.db, 'Audit concurrency');
    await Promise.all(Array.from({ length: 10 }, (_, i) => record(ws, `concurrent.${i}`)));
    const rows = await withTenant(handle.db, ws, (tx) => tx.select({ seq: auditLog.seq }).from(auditLog));
    expect(rows.map((r) => r.seq).sort((x, y) => Number(x - y))).toEqual(
      Array.from({ length: 10 }, (_, i) => BigInt(i + 1)),
    );
    expect(await verify(ws)).toBeUndefined();
  });

  it('refuses updates and deletes from the application role', async () => {
    const ws = await createWorkspace(handle.db, 'Audit immutable');
    await record(ws, 'x');
    await expectDbRefusal(
      withTenant(handle.db, ws, (tx) => tx.update(auditLog).set({ action: 'y' })),
      /permission denied for table audit_log/,
      '42501',
    );
    await expectDbRefusal(
      withTenant(handle.db, ws, (tx) => tx.delete(auditLog)),
      /permission denied for table audit_log/,
      '42501',
    );
  });

  it('refuses updates, deletes and truncate even from the owner', async () => {
    // Row triggers only fire when rows exist: make sure there is at least one.
    await record(await createWorkspace(handle.db, 'Audit owner'), 'x');
    await expect(owner.query(`UPDATE audit_log SET action = 'y'`)).rejects.toThrow(/append-only/);
    await expect(owner.query(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
    await expect(owner.query(`TRUNCATE audit_log`)).rejects.toThrow(/append-only/);
  });

  it('detects tampering done by disabling the protection', async () => {
    const ws = await createWorkspace(handle.db, 'Audit tamper');
    for (const action of ['one', 'two', 'three']) await record(ws, action);
    await owner.query('ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update_delete');
    try {
      await owner.query(`UPDATE audit_log SET data = '{"n":"forged"}' WHERE tenant_id = $1 AND seq = 2`, [ws.tenantId]);
    } finally {
      await owner.query('ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update_delete');
    }
    expect(await verify(ws)).toBe(2n);
  });
});
