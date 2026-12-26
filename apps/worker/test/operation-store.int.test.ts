import { randomUUID } from 'node:crypto';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresOperationStore } from '../src/operation-store.ts';

let handle: DatabaseHandle;
let store: PostgresOperationStore;
let tenantId: string;
let walletId: string;
let member: TelegramMember;

async function operation(
  status: 'preparing' | 'sent',
  txHash: string | null,
  amount?: string,
  kind = 'transfer',
): Promise<string> {
  const [row] = await withTenant(handle.db, { tenantId }, (tx) =>
    tx
      .insert(schema.agentOperations)
      .values({
        tenantId,
        walletId,
        kind,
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
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'operations test' });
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
  member = await telegramMember(handle.db, tenantId);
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
    const sent = await operation('sent', '0xother', '1500000000000000000');
    await member.told();
    await store.finish({ tenantId, operationId: sent }, 'confirmed');
    await store.finish({ tenantId, operationId: sent }, 'confirmed');
    expect(await member.told()).toEqual([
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

  it('leaves USDC on its way to a venue or back to its arrival, and tells one that failed', async () => {
    await member.told();
    for (const kind of ['venue-deposit', 'venue-withdraw']) {
      for (const status of ['confirmed', 'failed'] as const) {
        const operationId = await operation('sent', `0x${kind}-${status}`, '25000000', kind);
        await store.finish({ tenantId, operationId }, status);
      }
    }
    const failed = expect.objectContaining({ outcome: 'failed' }) as unknown;
    expect((await member.told()).map((a) => a.data)).toEqual([failed, failed]);
  });
});
