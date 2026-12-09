import { randomBytes, randomUUID } from 'node:crypto';
import { amount, assetId, evmChainId, type AssetId, type LedgerTransaction } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresHistoryStore } from '../src/history-store.ts';
import { PostgresPortfolioStore } from '../src/postgres-store.ts';
import { PostgresPriceHistoryStore } from '../src/price-history-store.ts';
import type { WalletRef } from '../src/store.ts';

// A chain the other store tests do not list tokens of (they share the database).
const OPTIMISM = evmChainId(10);
const ADDRESS = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
const SECOND_ADDRESS = '0x0000000000000000000000000000000000000001';
/** Tokens of this test only: other tests' movements never change their starts. */
const token = (): AssetId => assetId(OPTIMISM, 'erc20', `0x${randomBytes(20).toString('hex')}`);

let handle: DatabaseHandle;

async function createTenantWithWallet(): Promise<WalletRef> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  return withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'price starts test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'price starts test' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    const [wallet] = await tx
      .insert(schema.wallets)
      .values({ tenantId, namespace: 'eip155', address: ADDRESS, label: 'public' })
      .returning({ id: schema.wallets.id });
    if (!wallet) throw new Error('wallet not inserted');
    return { tenantId, walletId: wallet.id };
  });
}

async function addWallet(tenantId: string): Promise<string> {
  return withTenant(handle.db, { tenantId }, async (tx) => {
    const [wallet] = await tx
      .insert(schema.wallets)
      .values({ tenantId, namespace: 'eip155', address: SECOND_ADDRESS, label: 'public too' })
      .returning({ id: schema.wallets.id });
    if (!wallet) throw new Error('wallet not inserted');
    return wallet.id;
  });
}

function received(hash: string, asset: AssetId, delta: bigint, at: string): LedgerTransaction {
  return {
    chainId: OPTIMISM,
    hash,
    blockNumber: 1n,
    timestamp: new Date(at),
    status: 'success',
    movements: [{ assetId: asset, delta }],
    fee: null,
    feeAsset: asset,
    counterparty: null,
    kind: 'receive',
    complete: true,
    source: 'fake',
  };
}

beforeAll(() => {
  handle = createDatabase({ connectionString: inject('appUrl') });
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresPriceHistoryStore.assetStarts', () => {
  it("starts an asset held beyond what the history explains at that wallet's first transaction", async () => {
    const ref = await createTenantWithWallet();
    const portfolio = new PostgresPortfolioStore(handle.db);
    const history = new PostgresHistoryStore(handle.db);
    const [first, explained, older, unmoved] = [token(), token(), token(), token()];
    await portfolio.saveAssets(
      [first, explained, older, unmoved].map((id) => ({
        assetId: id,
        decimals: 6,
        provenance: { source: 'fake', fetchedAt: new Date() },
      })),
    );
    // The workspace's first movement, then the two tokens received later on.
    await history.saveStep(ref, OPTIMISM, {
      transactions: [
        received('0x01', first, 1n, '2024-01-01T00:00:00Z'),
        received('0x02', explained, 100n, '2025-06-01T00:00:00Z'),
        received('0x03', older, 10n, '2025-07-01T00:00:00Z'),
      ],
      state: '',
      complete: true,
      source: 'fake',
    });
    const ts = new Date('2026-12-01T00:00:00Z');
    const provenance = { source: 'fake', fetchedAt: ts };
    await portfolio.saveSnapshot(ref, {
      ts,
      balances: [
        // As much as its history explains; more than it explains (older than the history reaches);
        // never moved at all.
        { chainId: OPTIMISM, assetId: explained, amount: amount(100n, 6), provenance },
        { chainId: OPTIMISM, assetId: older, amount: amount(25n, 6), provenance },
        { chainId: OPTIMISM, assetId: unmoved, amount: amount(7n, 6), provenance },
      ],
      covered: [OPTIMISM],
      failed: [],
      sources: {},
    });

    // A second wallet, first seen moving later: its own unexplained balance starts there.
    const later = { tenantId: ref.tenantId, walletId: await addWallet(ref.tenantId) };
    const [laterFirst, laterHeld] = [token(), token()];
    await portfolio.saveAssets(
      [laterFirst, laterHeld].map((id) => ({
        assetId: id,
        decimals: 6,
        provenance: { source: 'fake', fetchedAt: ts },
      })),
    );
    await history.saveStep(later, OPTIMISM, {
      transactions: [received('0x04', laterFirst, 1n, '2025-09-01T00:00:00Z')],
      state: '',
      complete: true,
      source: 'fake',
    });
    await portfolio.saveSnapshot(later, {
      ts,
      balances: [{ chainId: OPTIMISM, assetId: laterHeld, amount: amount(3n, 6), provenance }],
      covered: [OPTIMISM],
      failed: [],
      sources: {},
    });

    const starts = await new PostgresPriceHistoryStore(handle.db).assetStarts();
    const walletFirst = new Date('2024-01-01T00:00:00Z');
    expect(starts.get(first)).toEqual(walletFirst);
    // Explained by its history: zero before its first movement, priced from there.
    expect(starts.get(explained)).toEqual(new Date('2025-06-01T00:00:00Z'));
    expect(starts.get(older)).toEqual(walletFirst);
    expect(starts.get(unmoved)).toEqual(walletFirst);
    expect(starts.get(laterHeld)).toEqual(new Date('2025-09-01T00:00:00Z'));
  });
});
