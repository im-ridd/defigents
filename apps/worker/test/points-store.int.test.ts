import { randomUUID } from 'node:crypto';
import { decimal } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresPointsStore } from '../src/points-store.ts';

const SOLANA_ADDRESS = 'CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est';
const EVM_ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
/** An account on the project that is not a wallet of the workspace (A9). */
const ACCOUNT = 'GhhFqLoqgtJHj9WAJz7KwiZCnAPoQdCou5jCvWoAyTcj';

let owner: DatabaseHandle;
let handle: DatabaseHandle;
let store: PostgresPointsStore;
let tenantId: string;

async function card(name: string, pointsSource: string | null): Promise<string> {
  const [row] = await owner.db
    .insert(schema.airdropProjects)
    .values({ name, category: 'perp_dex', status: 'farming', pointsSource })
    .returning({ id: schema.airdropProjects.id });
  if (!row) throw new Error('card not inserted');
  return row.id;
}

async function track(projectId: string, state: string, accounts: { label: string; address: string }[] = []) {
  await withTenant(handle.db, { tenantId }, (tx) =>
    tx.insert(schema.airdropTracking).values({ tenantId, projectId, state, accounts }),
  );
}

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresPointsStore(handle.db);
  tenantId = randomUUID();
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'points test' });
    await tx.insert(schema.wallets).values([
      { tenantId, namespace: 'solana', address: SOLANA_ADDRESS, label: 'public' },
      { tenantId, namespace: 'eip155', address: EVM_ADDRESS, label: 'public' },
    ]);
  });
});

afterAll(async () => {
  await handle.close();
  await owner.close();
});

describe('PostgresPointsStore', () => {
  let projectId: string;

  it("reads the wallets of the program's family and the accounts on the project, for the cards tracked", async () => {
    projectId = await card(`Points ${randomUUID()}`, 'imperial');
    await track(projectId, 'farming', [{ label: 'Trading account', address: ACCOUNT }]);
    await track(await card(`Skipped ${randomUUID()}`, 'imperial'), 'skipped');
    await track(await card(`Typed ${randomUUID()}`, null), 'farming');
    const mine = (await store.targets()).filter((t) => t.tenantId === tenantId);
    const byText = (a: string, b: string): number => a.localeCompare(b);
    expect(mine.map((t) => ({ ...t, addresses: t.addresses.toSorted(byText) }))).toEqual([
      { tenantId, projectId, source: 'imperial', addresses: [SOLANA_ADDRESS, ACCOUNT].toSorted(byText) },
    ]);
  });

  it("saves the reading as the day's points, over what was typed that day, and as the card's points", async () => {
    const target = { tenantId, projectId, source: 'imperial' as const, addresses: [SOLANA_ADDRESS] };
    await withTenant(handle.db, { tenantId }, (tx) =>
      tx.insert(schema.airdropPoints).values({ tenantId, projectId, day: '2026-12-10', points: '5' }),
    );
    await store.save(target, decimal('1250.5'), '2026-12-10');
    await store.save(target, decimal('1300'), '2026-12-11');

    const stored = await withTenant(handle.db, { tenantId }, async (tx) => ({
      points: await tx
        .select({
          day: schema.airdropPoints.day,
          points: schema.airdropPoints.points,
          source: schema.airdropPoints.source,
        })
        .from(schema.airdropPoints)
        .where(eq(schema.airdropPoints.projectId, projectId)),
      tracking: await tx
        .select({ points: schema.airdropTracking.points })
        .from(schema.airdropTracking)
        .where(eq(schema.airdropTracking.projectId, projectId)),
    }));
    expect(stored.points.toSorted((a, b) => a.day.localeCompare(b.day))).toEqual([
      { day: '2026-12-10', points: '1250.5', source: 'read' },
      { day: '2026-12-11', points: '1300', source: 'read' },
    ]);
    expect(stored.tracking).toEqual([{ points: '1300' }]);
  });
});
