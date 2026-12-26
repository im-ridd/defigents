import { randomUUID } from 'node:crypto';
import type { AssetId, ChainId, LedgerTransaction } from '@defigents/core';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { PostgresHistoryStore } from '../src/history-store.ts';

const ARBITRUM = 'eip155:42161' as ChainId;
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831` as AssetId;
const ETH = `${ARBITRUM}/slip44:60` as AssetId;
/** A fake that took the name, and even has a price. */
const SCAM = `${ARBITRUM}/erc20:0x00000000000000000000000000000000000000bb` as AssetId;
const MINUTE = 60_000;

let owner: DatabaseHandle;
let handle: DatabaseHandle;
let history: PostgresHistoryStore;
let member: TelegramMember;
const tenantId = randomUUID();
const managedWalletId = randomUUID();
const managed = { tenantId, walletId: randomUUID() };
const followed = { tenantId, walletId: randomUUID() };
const account = `0x${randomUUID().replaceAll('-', '')}00000000`;

type Moves = readonly (readonly [AssetId, bigint])[];

function transaction(moves: Moves, minutesAgo = 5, over: Partial<LedgerTransaction> = {}): LedgerTransaction {
  return {
    chainId: ARBITRUM,
    hash: `0x${randomUUID()}`,
    blockNumber: 100n,
    timestamp: new Date(Date.now() - minutesAgo * MINUTE),
    status: 'success',
    movements: moves.map(([assetId, delta]) => ({ assetId, delta })),
    fee: null,
    feeAsset: ETH,
    counterparty: null,
    kind: 'other',
    complete: true,
    source: 'fake',
    ...over,
  };
}

const read = (transactions: LedgerTransaction[], ref = managed): Promise<void> =>
  history.saveStep(ref, ARBITRUM, { source: 'fake', transactions, state: 'end', complete: true });

const funds = (direction: 'in' | 'out', ...amounts: string[]) => ({
  kind: 'agents.wallet.funds',
  data: { direction, wallet: 'Perps', network: expect.any(String) as string, amounts },
});

async function operation(over: Partial<typeof schema.agentOperations.$inferInsert>): Promise<void> {
  await withTenant(handle.db, { tenantId }, (tx) =>
    tx.insert(schema.agentOperations).values({
      tenantId,
      walletId: managedWalletId,
      chainId: ARBITRUM,
      assetId: USDC,
      destination: account,
      status: 'sent',
      amount: '5000000',
      sentAt: new Date(Date.now() - 10 * MINUTE),
      ...over,
    }),
  );
}

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  handle = createDatabase({ connectionString: inject('appUrl') });
  history = new PostgresHistoryStore(handle.db);
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'funds test' });
    await tx.insert(schema.managedWallets).values({
      id: managedWalletId,
      tenantId,
      name: 'Perps',
      goal: 'trading',
      origin: 'created',
      state: 'active',
      evmAddress: account,
      confirmedAt: new Date(),
      createdAt: new Date(Date.now() - 12 * 60 * MINUTE),
    });
    const wallet = { tenantId, namespace: 'eip155', label: 'Perps' };
    await tx.insert(schema.wallets).values([
      { ...wallet, id: managed.walletId, address: account, kind: 'execution', managedWalletId },
      { ...wallet, id: followed.walletId, address: account.replace('0x', '0xf').slice(0, 42) },
    ]);
  });
  member = await telegramMember(handle.db, tenantId);
  for (const [id, symbol, decimals, usd, spam] of [
    [USDC, 'USDC', 6, '1', false],
    [ETH, 'ETH', 18, '3000', false],
    [SCAM, 'USDC', 6, '1', true],
  ] as const) {
    const known = { symbol, decimals, spam };
    await owner.db
      .insert(schema.assets)
      .values({ id, chainId: ARBITRUM, source: 'test', ...known })
      .onConflictDoUpdate({ target: schema.assets.id, set: known });
    await owner.db
      .insert(schema.latestPrices)
      .values({ assetId: id, ts: new Date(), usd, source: 'test' })
      .onConflictDoUpdate({ target: schema.latestPrices.assetId, set: { usd } });
  }
});

beforeEach(async () => {
  await owner.db.execute(sql`DELETE FROM agent_operations WHERE tenant_id = ${tenantId}`);
});

afterAll(async () => {
  await handle.close();
  await owner.close();
});

describe('funds of a managed wallet moved without the app', () => {
  it('tells what it received, once', async () => {
    const received = transaction([[USDC, 10_000_000n]]);
    await read([received]);
    expect(await member.told()).toEqual([funds('in', '10 USDC')]);
    await read([received]);
    expect(await member.told()).toEqual([]);
  });

  it('warns of what left it, and leaves out what came in with it', async () => {
    await read([
      transaction([
        [USDC, -3_500_000n],
        [ETH, 10n ** 15n],
      ]),
    ]);
    expect(await member.told()).toEqual([funds('out', '3.5 USDC')]);
  });

  it('says nothing of fake tokens, dust and failed transactions', async () => {
    await read([
      transaction([[SCAM, 10_000_000n]]),
      transaction([[USDC, 1000n]]),
      transaction([[USDC, 10_000_000n]], 5, { status: 'failed' }),
    ]);
    expect(await member.told()).toEqual([]);
  });

  it('says nothing old: from before the wallet was made, or read too late', async () => {
    await read([transaction([[USDC, 10_000_000n]], 13 * 60), transaction([[USDC, 10_000_000n]], 25 * 60)]);
    expect(await member.told()).toEqual([]);
  });

  it('says nothing of a wallet that is only read', async () => {
    await read([transaction([[USDC, 10_000_000n]])], followed);
    expect(await member.told()).toEqual([]);
  });

  it('leaves what the app sent to its own messages', async () => {
    const sent = transaction([[USDC, -5_000_000n]]);
    await operation({ kind: 'transfer', txHash: sent.hash });
    await read([sent]);
    expect(await member.told()).toEqual([]);
  });

  it('leaves a withdrawal from a venue to the job that awaits it, one lost long ago aside', async () => {
    await operation({ kind: 'venue-withdraw' });
    await read([transaction([[USDC, 4_000_000n]])]);
    expect(await member.told()).toEqual([]);
    await owner.db.execute(
      sql`UPDATE agent_operations SET sent_at = now() - interval '3 days' WHERE tenant_id = ${tenantId}`,
    );
    await read([transaction([[USDC, 4_000_000n]])]);
    expect(await member.told()).toEqual([funds('in', '4 USDC')]);
  });
});
