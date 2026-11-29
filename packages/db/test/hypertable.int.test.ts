import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import { balanceSnapshots } from '../src/schema/index.ts';
import { tenantBalanceSnapshots } from '../src/views.ts';
import {
  addWallet,
  appDatabase,
  createWorkspace,
  expectDbRefusal,
  ownerClient,
  randomAddress,
  type Workspace,
} from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_OPTION_VIOLATION = '44000';

const DAY = 24 * 3600 * 1000;
/** 30 daily snapshots: with 7-day chunks this creates several chunks, written by the application role. */
const DAYS = 30;
const USDC = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';

let handle: DatabaseHandle;
let owner: pg.Client;
let alice: Workspace;
let bob: Workspace;
let bobWalletId: string;

async function seed(ws: Workspace): Promise<string> {
  const walletId = await addWallet(handle.db, ws, randomAddress());
  const now = Date.now();
  await withTenant(handle.db, ws, (tx) =>
    tx.insert(tenantBalanceSnapshots).values(
      Array.from({ length: DAYS }, (_, i) => ({
        tenantId: ws.tenantId,
        walletId,
        assetId: USDC,
        ts: new Date(now - i * DAY),
        raw: String(100_000_072n + BigInt(i)),
        decimals: '6',
        source: 'test',
      })),
    ),
  );
  return walletId;
}

async function aliceRows(): Promise<{ tenantId: string; raw: string }[]> {
  return withTenant(handle.db, alice, (tx) => tx.select().from(tenantBalanceSnapshots));
}

beforeAll(async () => {
  handle = appDatabase();
  owner = await ownerClient();
  alice = await createWorkspace(handle.db, 'Alice hypertable');
  bob = await createWorkspace(handle.db, 'Bob hypertable');
  await seed(alice);
  bobWalletId = await seed(bob);
});

afterAll(async () => {
  await handle.close();
  await owner.end();
});

describe('balance_snapshots hypertable (guarded view pattern)', () => {
  it('is a TimescaleDB hypertable split into several chunks', async () => {
    const { rows } = await owner.query<{ chunks: number }>(
      `SELECT count(*)::int AS chunks FROM show_chunks('balance_snapshots')`,
    );
    expect(rows[0]?.chunks).toBeGreaterThan(2);
  });

  it('isolates tenants through the guarded view and keeps exact amounts', async () => {
    const rows = await aliceRows();
    expect(rows).toHaveLength(DAYS);
    expect(new Set(rows.map((r) => r.tenantId))).toEqual(new Set([alice.tenantId]));
    expect(rows.map((r) => BigInt(r.raw))).toContain(100_000_072n);
  });

  it('shows nothing through the view without a tenant context', async () => {
    expect(await handle.db.select().from(tenantBalanceSnapshots)).toHaveLength(0);
  });

  it('refuses writes for another tenant through the view', async () => {
    const attempt = withTenant(handle.db, alice, (tx) =>
      tx.insert(tenantBalanceSnapshots).values({
        tenantId: bob.tenantId,
        walletId: bobWalletId,
        assetId: USDC,
        ts: new Date(),
        raw: '1',
        decimals: '6',
        source: 'test',
      }),
    );
    await expectDbRefusal(attempt, /check option/, CHECK_OPTION_VIOLATION);
  });

  it('denies the application role any direct access to the hypertable', async () => {
    const attempt = withTenant(handle.db, alice, (tx) => tx.select().from(balanceSnapshots));
    await expectDbRefusal(attempt, /permission denied for table balance_snapshots/, INSUFFICIENT_PRIVILEGE);
  });

  it('denies the application role direct access to chunks', async () => {
    const { rows } = await owner.query<{ chunk: string }>(
      `SELECT show_chunks('balance_snapshots')::text AS chunk LIMIT 1`,
    );
    const attempt = withTenant(handle.db, alice, (tx) => tx.execute(`SELECT count(*) FROM ${rows[0]?.chunk ?? ''}`));
    await expectDbRefusal(attempt, /permission denied for table _hyper_/, INSUFFICIENT_PRIVILEGE);
  });

  it('keeps isolation after chunks are compressed (possible because the table has no RLS)', async () => {
    const { rows } = await owner.query<{ compressed: number }>(
      `SELECT count(compress_chunk(c, if_not_compressed => true))::int AS compressed FROM show_chunks('balance_snapshots', older_than => INTERVAL '8 days') c`,
    );
    expect(rows[0]?.compressed).toBeGreaterThan(0);
    const after = await aliceRows();
    expect(after).toHaveLength(DAYS);
    expect(new Set(after.map((r) => r.tenantId))).toEqual(new Set([alice.tenantId]));
  });
});
