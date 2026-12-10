import { randomUUID } from 'node:crypto';
import { decimal, type VenueFill } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { VenueTarget } from '../src/jobs/venue-jobs.ts';
import { PostgresVenueStore } from '../src/venue-store.ts';

const SOLANA_ADDRESS = 'CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est';
const EVM_ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';

let owner: DatabaseHandle;
let handle: DatabaseHandle;
let store: PostgresVenueStore;
let tenantId: string;
let solanaWallet: string;

async function card(name: string, venue: string | null): Promise<string> {
  const [row] = await owner.db
    .insert(schema.airdropProjects)
    .values({ name, category: 'perp_dex', status: 'farming', venue })
    .returning({ id: schema.airdropProjects.id });
  if (!row) throw new Error('card not inserted');
  return row.id;
}

async function track(projectId: string, state: string, walletIds: string[] = []): Promise<void> {
  await withTenant(handle.db, { tenantId }, (tx) =>
    tx.insert(schema.airdropTracking).values({ tenantId, projectId, state, walletIds }),
  );
}

const fill = (id: string, at: string): VenueFill => ({
  id,
  at: new Date(at),
  notionalUsd: decimal('100.5'),
  feeUsd: decimal('0.04'),
  pnlUsd: decimal('-0.04'),
});

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresVenueStore(handle.db);
  tenantId = randomUUID();
  solanaWallet = await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'venue test' });
    const [solana] = await tx
      .insert(schema.wallets)
      .values([
        { tenantId, namespace: 'solana', address: SOLANA_ADDRESS, label: 'public' },
        { tenantId, namespace: 'eip155', address: EVM_ADDRESS, label: 'public' },
      ])
      .returning({ id: schema.wallets.id });
    if (!solana) throw new Error('wallet not inserted');
    return solana.id;
  });
});

afterAll(async () => {
  await handle.close();
  await owner.close();
});

describe('PostgresVenueStore', () => {
  let target: VenueTarget;

  it("reads the wallets of the venue's family for the cards tracked with a venue", async () => {
    await track(await card(`Venue ${randomUUID()}`, 'pacifica'), 'farming');
    await track(await card(`Skipped ${randomUUID()}`, 'pacifica'), 'skipped');
    await track(await card(`No venue ${randomUUID()}`, null), 'farming');
    const mine = (await store.targets()).filter((t) => t.tenantId === tenantId);
    expect(mine).toEqual([{ tenantId, walletId: solanaWallet, address: SOLANA_ADDRESS, venue: 'pacifica' }]);
    target = mine[0]!;
  });

  it('stores each fill once, and the account with how far its fills were read', async () => {
    expect(await store.progress(target)).toBeNull();
    await store.saveFills(target, [fill('2', '2026-12-02T00:00:00Z'), fill('1', '2026-12-01T00:00:00Z')]);
    await store.saveFills(target, [fill('2', '2026-12-02T00:00:00Z')]);
    const progress = { newestAt: new Date('2026-12-02T00:00:00Z'), resumeAt: null, complete: true };
    await store.saveAccount(target, { equityUsd: decimal('10'), pnlUsd: decimal('-1') }, progress);
    expect(await store.progress(target)).toEqual(progress);

    const stored = await withTenant(handle.db, { tenantId }, async (tx) => ({
      fills: await tx.select().from(schema.venueFills),
      accounts: await tx.select().from(schema.venueAccounts),
    }));
    expect(stored.fills.map((f) => `${f.fillId} ${f.notionalUsd}`).toSorted((a, b) => a.localeCompare(b))).toEqual([
      '1 100.5',
      '2 100.5',
    ]);
    expect(stored.accounts).toMatchObject([{ found: true, equityUsd: '10', pnlUsd: '-1', complete: true }]);

    await store.saveAccount(target, null, progress);
    const [account] = await withTenant(handle.db, { tenantId }, (tx) => tx.select().from(schema.venueAccounts));
    expect(account).toMatchObject({ found: false, equityUsd: null, complete: true });
  });

  it('keeps every workspace to its own fills', async () => {
    const other = randomUUID();
    const seen = await withTenant(handle.db, { tenantId: other }, (tx) => tx.select().from(schema.venueFills));
    expect(seen).toEqual([]);
  });
});
