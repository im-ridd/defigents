import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  createTelegramLinkCode,
  dueAlerts,
  linkTelegramChat,
  schema,
  withTenant,
  withUser,
  type DatabaseHandle,
} from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresOperationStore } from '../src/operation-store.ts';

let handle: DatabaseHandle;
let store: PostgresOperationStore;
let tenantId: string;
let walletId: string;
let userId: string;

async function operation(status: 'preparing' | 'sent', txHash: string | null, amount?: string): Promise<string> {
  const [row] = await withTenant(handle.db, { tenantId }, (tx) =>
    tx
      .insert(schema.agentOperations)
      .values({
        tenantId,
        walletId,
        chainId: 'eip155:42161',
        assetId: 'eip155:42161/slip44:60',
        destination: '0x52908400098527886e0f7030069857d2e4169ee7',
        status,
        txHash,
        amount: amount ?? null,
        sentAt: status === 'sent' ? new Date() : null,
      })
      .returning({ id: schema.agentOperations.id }),
  );
  if (!row) throw new Error('operation not inserted');
  return row.id;
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresOperationStore(handle.db);
  tenantId = randomUUID();
  walletId = randomUUID();
  userId = randomUUID();
  await withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'operations test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'operations owner' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    await tx.insert(schema.managedWallets).values({
      id: walletId,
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

describe('PostgresOperationStore', () => {
  it('follows only sent operations, and records their end once', async () => {
    const sent = await operation('sent', '0xhash');
    const preparing = await operation('preparing', null);
    expect(await store.sent({ tenantId, operationId: sent })).toMatchObject({
      chainId: 'eip155:42161',
      txHash: '0xhash',
    });
    expect(await store.sent({ tenantId, operationId: preparing })).toBeUndefined();
    // Another workspace sees nothing.
    expect(await store.sent({ tenantId: randomUUID(), operationId: sent })).toBeUndefined();

    await store.finish({ tenantId, operationId: sent }, 'failed');
    await store.finish({ tenantId, operationId: sent }, 'confirmed');
    const [row] = await withTenant(handle.db, { tenantId }, (tx) =>
      tx.select().from(schema.agentOperations).where(eq(schema.agentOperations.id, sent)),
    );
    expect(row).toMatchObject({ status: 'failed', error: expect.stringMatching(/fee was spent/u) as unknown });
    expect(row?.finishedAt).toBeInstanceOf(Date);
    expect(await store.sent({ tenantId, operationId: sent })).toBeUndefined();
  });

  it('tells the members of the workspace how a transfer ended, once', async () => {
    const code = randomUUID();
    await withUser(handle.db, userId, (tx) => createTelegramLinkCode(tx, userId, code, new Date(Date.now() + 60_000)));
    const chatId = String(Date.now());
    expect(await linkTelegramChat(handle.db, code, chatId, undefined)).toBe(userId);
    const sent = await operation('sent', '0xother', '1500000000000000000');
    await store.finish({ tenantId, operationId: sent }, 'confirmed');
    await store.finish({ tenantId, operationId: sent }, 'confirmed');
    const mine = (await dueAlerts(handle.db, 100)).filter((a) => a.chatId === chatId);
    expect(mine.map((a) => ({ kind: a.kind, data: a.data }))).toEqual([
      {
        kind: 'agents.transfer.finished',
        data: {
          outcome: 'confirmed',
          wallet: 'Trading',
          amount: expect.any(String) as string,
          symbol: expect.any(String) as string,
          network: expect.any(String) as string,
        },
      },
    ]);
  });
});
