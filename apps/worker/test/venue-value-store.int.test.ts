import { randomUUID } from 'node:crypto';
import { decimal, HYPERLIQUID } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { VenueValueTarget } from '../src/jobs/venue-values.ts';
import { PostgresVenueValueStore } from '../src/venue-value-store.ts';

let handle: DatabaseHandle;
let store: PostgresVenueValueStore;
let target: VenueValueTarget;

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 16, 22);

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresVenueValueStore(handle.db);
  const tenantId = randomUUID();
  const userId = randomUUID();
  const managedWalletId = randomUUID();
  target = { tenantId, managedWalletId, venue: HYPERLIQUID, network: 'mainnet' };
  await withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'venue values test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'venue values owner' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    await tx.insert(schema.managedWallets).values({
      id: managedWalletId,
      tenantId,
      name: 'Trading',
      goal: 'trading',
      origin: 'created',
      state: 'active',
      evmAddress: '0x0000000000000000000000000000000000000001',
      confirmedAt: new Date(),
    });
  });
});

afterAll(async () => {
  await handle.close();
});

async function rows(tenantId: string): Promise<[number, string][]> {
  const v = schema.venueAccountValues;
  const found = await withTenant(handle.db, { tenantId }, (tx) =>
    tx.select({ at: v.at, value: v.value }).from(v).orderBy(asc(v.at)),
  );
  return found.map((r) => [r.at.getTime(), r.value]);
}

describe('PostgresVenueValueStore (Agents 3-10f)', () => {
  it('adds the past once, replaces the reading of the same hour, and keeps workspaces apart', async () => {
    expect(await store.hasVenueValues(target)).toBe(false);
    const past = [
      { at: new Date(NOW - 2 * HOUR), value: decimal('50') },
      { at: new Date(NOW - HOUR), value: decimal('60.5') },
    ];
    await store.saveVenueValues(target, past, { at: new Date(NOW), value: decimal('70') });
    expect(await store.hasVenueValues(target)).toBe(true);
    // The past again (another reading of the venue) changes nothing; the hour's reading is replaced.
    await store.saveVenueValues(target, [{ at: new Date(NOW - HOUR), value: decimal('1') }], {
      at: new Date(NOW),
      value: decimal('71.25'),
    });
    expect(await rows(target.tenantId)).toEqual([
      [NOW - 2 * HOUR, '50.000000000000000000'],
      [NOW - HOUR, '60.500000000000000000'],
      [NOW, '71.250000000000000000'],
    ]);
    expect(await store.hasVenueValues({ ...target, network: 'testnet' })).toBe(false);
    expect(await store.hasVenueValues({ ...target, tenantId: randomUUID() })).toBe(false);
  });
});
