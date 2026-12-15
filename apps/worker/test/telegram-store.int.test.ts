import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  createTelegramLinkCode,
  dueAlerts,
  schema,
  withTenant,
  withUser,
  type DatabaseHandle,
} from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresChatAccounts } from '../src/alerts/telegram-store.ts';

let handle: DatabaseHandle;
let accounts: PostgresChatAccounts;
const userId = randomUUID();
const own = randomUUID();
const viewed = randomUUID();
const plain = randomUUID();
// A chat id no other test uses.
const chatId = String(8_000_000 + Number.parseInt(randomUUID().slice(0, 5), 16));

async function workspace(tenantId: string, name: string, role: 'owner' | 'viewer', agents: boolean): Promise<void> {
  await withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name });
    await tx.insert(schema.memberships).values({ tenantId, userId, role });
    if (agents) await tx.insert(schema.agentsActivations).values({ tenantId, noticeVersion: 1, activatedBy: userId });
  });
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  accounts = new PostgresChatAccounts(handle.db);
  await withTenant(handle.db, { tenantId: own, userId }, (tx) =>
    tx.insert(schema.users).values({ id: userId, displayName: 'chat owner' }),
  );
  await workspace(own, 'A own', 'owner', true);
  await workspace(viewed, 'B viewed', 'viewer', true);
  await workspace(plain, 'C plain', 'owner', false);
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresChatAccounts', () => {
  it('knows nothing of a chat before it is linked', async () => {
    expect(await accounts.status(chatId)).toBeUndefined();
    expect(await accounts.pauseAll(chatId)).toBeUndefined();
    expect(await accounts.link('unknown-code-0000000', chatId, undefined)).toBe(false);
  });

  it('links the chat with the code from the app', async () => {
    const code = randomUUID();
    await withUser(handle.db, userId, (tx) => createTelegramLinkCode(tx, userId, code, new Date(Date.now() + 60_000)));
    expect(await accounts.link(code, chatId, 'owner_tg')).toBe(true);
    expect(await accounts.status(chatId)).toEqual([
      { name: 'A own', state: 'active', wallets: 0 },
      { name: 'B viewed', state: 'active', wallets: 0 },
      { name: 'C plain', state: 'off', wallets: 0 },
    ]);
  });

  it('pauses Agents where the user manages it, with the audit, and only once', async () => {
    expect(await accounts.pauseAll(chatId)).toEqual({ paused: ['A own'], alreadyPaused: [], notAllowed: ['B viewed'] });
    expect(await accounts.pauseAll(chatId)).toEqual({ paused: [], alreadyPaused: ['A own'], notAllowed: ['B viewed'] });
    const audit = await withTenant(handle.db, { tenantId: own, userId }, (tx) =>
      tx
        .select({ action: schema.auditLog.action, actor: schema.auditLog.actorUserId, data: schema.auditLog.data })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.tenantId, own)),
    );
    expect(audit).toEqual([{ action: 'agents.paused', actor: userId, data: { channel: 'telegram' } }]);
    expect((await accounts.status(chatId))?.[0]).toEqual({ name: 'A own', state: 'paused', wallets: 0 });
    const told = (await dueAlerts(handle.db, 100)).filter((a) => a.chatId === chatId);
    expect(told.map((a) => a.data)).toEqual([{ paused: true, workspace: 'A own', wallet: null, channel: 'telegram' }]);
  });

  it('forgets the chat on /stop', async () => {
    expect(await accounts.unlink(chatId)).toBe(true);
    expect(await accounts.unlink(chatId)).toBe(false);
    expect(await accounts.status(chatId)).toBeUndefined();
  });
});
