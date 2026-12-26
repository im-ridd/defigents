import { randomUUID } from 'node:crypto';
import type { Alert } from '@defigents/core';
import { eq, sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  alertDelivered,
  createTelegramLinkCode,
  dueAlerts,
  linkTelegramChat,
  raiseAlert,
  raiseOperatorAlert,
  telegramChatUser,
  unlinkTelegramChat,
} from '../src/alerts.ts';
import { raiseSwapAlert } from '../src/swaps.ts';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant, withUser } from '../src/context.ts';
import { managedWallets, swapOrders, telegramLinks } from '../src/schema/index.ts';
import {
  appDatabase,
  createWorkspace,
  expectDbRefusal,
  ownerClient,
  randomAddress,
  type Workspace,
} from './helpers.ts';

let app: DatabaseHandle;
let owner: pg.Client;
let alice: Workspace;
let bob: Workspace;
let chats = 0;

const transfer: Alert = {
  kind: 'agents.transfer.finished',
  data: { outcome: 'confirmed', wallet: 'Farm', amount: '1', symbol: 'ETH', network: 'Arbitrum' },
};
const locked: Alert = { kind: 'operator.signer.locked', data: { state: 'locked' } };
const trial: Alert = { kind: 'paper.trial', data: { trial: 'Crowded coins', lines: ['Opened AAA'], more: 0 } };

/** A link code for the user, as the API creates it. */
async function linkCode(userId: string, expiresInSeconds = 600): Promise<string> {
  const code = randomUUID();
  await withUser(app.db, userId, (tx) =>
    createTelegramLinkCode(tx, userId, code, new Date(Date.now() + expiresInSeconds * 1000)),
  );
  return code;
}

async function linkChat(userId: string): Promise<string> {
  const chatId = String(1_000_000 + ++chats);
  expect(await linkTelegramChat(app.db, await linkCode(userId), chatId, 'someone')).toBe(userId);
  return chatId;
}

/** Sends every due alert and returns them; outcomes default to `sent`. */
async function deliverAll(outcome: 'sent' | 'retry' | 'failed' = 'sent') {
  const due = await dueAlerts(app.db, 100);
  for (const alert of due) await alertDelivered(app.db, alert.id, outcome, outcome === 'sent' ? undefined : 'boom');
  return due;
}

beforeAll(async () => {
  app = appDatabase();
  owner = await ownerClient();
  alice = await createWorkspace(app.db, 'Alice alerts');
  bob = await createWorkspace(app.db, 'Bob alerts');
});

afterAll(async () => {
  await owner.end();
  await app.close();
});

describe('telegram links', () => {
  it('a code links the chat once, and an expired code never', async () => {
    const code = await linkCode(alice.userId);
    expect(await linkTelegramChat(app.db, code, '42', 'alice')).toBe(alice.userId);
    expect(await linkTelegramChat(app.db, code, '43', 'alice')).toBeUndefined();
    expect(await telegramChatUser(app.db, '42')).toBe(alice.userId);
    const expired = await linkCode(bob.userId, -1);
    expect(await linkTelegramChat(app.db, expired, '44', 'bob')).toBeUndefined();
    expect(await telegramChatUser(app.db, '44')).toBeUndefined();
  });

  it('a chat belongs to one user: linking it again moves it', async () => {
    const chatId = await linkChat(bob.userId);
    expect(await linkTelegramChat(app.db, await linkCode(alice.userId), chatId, undefined)).toBe(alice.userId);
    expect(await telegramChatUser(app.db, chatId)).toBe(alice.userId);
    const bobsChat = await withUser(app.db, bob.userId, (tx) => tx.select().from(telegramLinks));
    expect(bobsChat).toEqual([]);
  });

  it('users see only their own chat and may only switch categories off', async () => {
    const mine = await withUser(app.db, alice.userId, (tx) => tx.select().from(telegramLinks));
    expect(mine.map((l) => l.userId)).toEqual([alice.userId]);
    expect(await withUser(app.db, bob.userId, (tx) => tx.select().from(telegramLinks))).toEqual([]);
    await withUser(app.db, alice.userId, (tx) =>
      tx
        .update(telegramLinks)
        .set({ muted: ['operator'] })
        .where(eq(telegramLinks.userId, alice.userId)),
    );
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) =>
        tx.update(telegramLinks).set({ chatId: '7' }).where(eq(telegramLinks.userId, alice.userId)),
      ),
      /permission denied/,
      '42501',
    );
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) =>
        tx
          .update(telegramLinks)
          .set({ muted: ['prices'] })
          .where(eq(telegramLinks.userId, alice.userId)),
      ),
      /telegram_links_muted/,
    );
    await withUser(app.db, alice.userId, (tx) =>
      tx.update(telegramLinks).set({ muted: [] }).where(eq(telegramLinks.userId, alice.userId)),
    );
  });

  it('only the newest code of a user works', async () => {
    const older = await linkCode(bob.userId);
    const newer = await linkCode(bob.userId);
    expect(await linkTelegramChat(app.db, older, '77', undefined)).toBeUndefined();
    expect(await linkTelegramChat(app.db, newer, '77', undefined)).toBe(bob.userId);
    expect(await unlinkTelegramChat(app.db, '77')).toBe(true);
  });

  it('/stop forgets the chat', async () => {
    const chatId = await linkChat(bob.userId);
    expect(await unlinkTelegramChat(app.db, chatId)).toBe(true);
    expect(await unlinkTelegramChat(app.db, chatId)).toBe(false);
    expect(await telegramChatUser(app.db, chatId)).toBeUndefined();
  });

  it('the app role never reads the queue of alerts', async () => {
    await expectDbRefusal(app.db.execute(sql`select * from alerts`), /permission denied/, '42501');
  });
});

describe('alerts', () => {
  it('a workspace alert reaches its members with a chat, once per cooldown', async () => {
    await deliverAll();
    const once = { dedupKey: `transfer:${randomUUID()}`, cooldownSeconds: 3600 };
    expect(await withTenant(app.db, alice, (tx) => raiseAlert(tx, transfer, once))).toBe(1);
    expect(await withTenant(app.db, alice, (tx) => raiseAlert(tx, transfer, once))).toBe(0);
    const due = await deliverAll();
    // Alice's chat is the one she linked last (the test above moved it).
    const [link] = await withUser(app.db, alice.userId, (tx) => tx.select().from(telegramLinks));
    expect(due).toEqual([
      { id: expect.any(String) as string, chatId: link?.chatId, kind: transfer.kind, data: transfer.data, attempts: 0 },
    ]);
    expect(await dueAlerts(app.db, 100)).toEqual([]);
  });

  it('members without a chat get nothing, and operator alerts cannot be raised for a workspace', async () => {
    const lonely = await createWorkspace(app.db, 'No chat');
    expect(
      await withTenant(app.db, lonely, (tx) => raiseAlert(tx, transfer, { dedupKey: 'x', cooldownSeconds: 0 })),
    ).toBe(0);
    expect(await withTenant(app.db, alice, (tx) => raiseAlert(tx, locked, { dedupKey: 'y', cooldownSeconds: 0 }))).toBe(
      0,
    );
  });

  it('a muted category is not queued', async () => {
    await withUser(app.db, alice.userId, (tx) =>
      tx
        .update(telegramLinks)
        .set({ muted: ['agents'] })
        .where(eq(telegramLinks.userId, alice.userId)),
    );
    const once = { dedupKey: `muted:${randomUUID()}`, cooldownSeconds: 0 };
    expect(await withTenant(app.db, alice, (tx) => raiseAlert(tx, transfer, once))).toBe(0);
    await withUser(app.db, alice.userId, (tx) =>
      tx.update(telegramLinks).set({ muted: [] }).where(eq(telegramLinks.userId, alice.userId)),
    );
  });

  it('operator alerts reach the platform account only', async () => {
    const operator = await createWorkspace(app.db, 'Platform');
    await owner.query(
      `INSERT INTO bootstrap_tokens (token_hash, expires_at, used_at, used_by) VALUES ($1, now(), now(), $2)`,
      [randomUUID(), operator.userId],
    );
    const chatId = await linkChat(operator.userId);
    await deliverAll();
    expect(await raiseOperatorAlert(app.db, locked, { dedupKey: `signer:${randomUUID()}`, cooldownSeconds: 60 })).toBe(
      1,
    );
    expect((await deliverAll()).map((a) => a.chatId)).toEqual([chatId]);

    // The trials of the Lab reach the same account, under the category of what moves no funds.
    const mute = (muted: string[]) =>
      withUser(app.db, operator.userId, (tx) =>
        tx.update(telegramLinks).set({ muted }).where(eq(telegramLinks.userId, operator.userId)),
      );
    const tell = () => raiseOperatorAlert(app.db, trial, { dedupKey: `trial:${randomUUID()}`, cooldownSeconds: 0 });
    await mute(['operator']);
    expect(await tell()).toBe(1);
    expect((await deliverAll()).map((a) => a.data)).toEqual([trial.data]);
    await mute(['paper']);
    expect(await tell()).toBe(0);
  });

  it('a failed delivery is retried later, three attempts at most', async () => {
    await withTenant(app.db, alice, (tx) =>
      raiseAlert(tx, transfer, { dedupKey: `retry:${randomUUID()}`, cooldownSeconds: 0 }),
    );
    const [first] = await deliverAll('retry');
    expect(first).toBeDefined();
    expect(await dueAlerts(app.db, 100)).toEqual([]);
    await owner.query(`UPDATE alerts SET next_attempt_at = now() WHERE id = $1`, [first?.id]);
    await deliverAll('retry');
    await owner.query(`UPDATE alerts SET next_attempt_at = now() WHERE id = $1`, [first?.id]);
    await deliverAll('retry');
    const { rows } = await owner.query<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM alerts WHERE id = $1`,
      [first?.id],
    );
    expect(rows).toEqual([{ status: 'failed', attempts: 3 }]);
  });

  it('alerts not sent within a day are given up', async () => {
    await withTenant(app.db, alice, (tx) =>
      raiseAlert(tx, transfer, { dedupKey: `old:${randomUUID()}`, cooldownSeconds: 0 }),
    );
    await owner.query(`UPDATE alerts SET created_at = now() - interval '25 hours' WHERE status = 'pending'`);
    expect(await dueAlerts(app.db, 100)).toEqual([]);
  });
});

describe('swap alerts (Agents 3-8b)', () => {
  it('tell the swap in whole units with its symbols and network, once per stage', async () => {
    const ws = await createWorkspace(app.db, 'Swapper');
    const chatId = await linkChat(ws.userId);
    const usdc = `eip155:42161/erc20:${randomAddress()}`;
    const unknown = `eip155:42161/erc20:${randomAddress()}`;
    await owner.query(
      `INSERT INTO assets (id, chain_id, source, symbol, decimals) VALUES ($1, 'eip155:42161', 'test', 'USDC', 6)`,
      [usdc],
    );
    let orderId = '';
    const swapId = await withTenant(app.db, ws, async (tx) => {
      const [wallet] = await tx
        .insert(managedWallets)
        .values({
          tenantId: ws.tenantId,
          name: 'Trading',
          goal: 'trading',
          origin: 'created',
          state: 'active',
          evmAddress: randomAddress(),
          confirmedAt: new Date(),
        })
        .returning({ id: managedWallets.id });
      const [swap] = await tx
        .insert(swapOrders)
        .values({
          tenantId: ws.tenantId,
          walletId: wallet?.id ?? '',
          chain: 'eip155:42161',
          sellAsset: usdc,
          buyAsset: unknown,
          sellAmount: '12500000',
          minBuy: '777',
          quotedBuy: '800',
          slippageBps: 50,
          expiresAt: new Date(Date.now() + 600_000),
        })
        .returning({ id: swapOrders.id });
      const [order] = await tx
        .insert(swapOrders)
        .values({
          tenantId: ws.tenantId,
          walletId: wallet?.id ?? '',
          chain: 'eip155:42161',
          sellAsset: unknown,
          buyAsset: usdc,
          sellAmount: '1000',
          minBuy: '12000000',
          quotedBuy: '12500000',
          slippageBps: 400,
          status: 'armed',
          kind: 'limit-sell',
          triggerPrice: '12500',
          worstPrice: '12000',
          triggeredPrice: '12501.5',
          expiresAt: new Date(Date.now() + 600_000),
        })
        .returning({ id: swapOrders.id });
      orderId = order?.id ?? '';
      return swap?.id ?? '';
    });
    await withTenant(app.db, ws, (tx) => raiseSwapAlert(tx, swapId, 'placed'));
    await withTenant(app.db, ws, (tx) => raiseSwapAlert(tx, swapId, 'placed'));
    await withTenant(app.db, ws, (tx) => raiseSwapAlert(tx, swapId, 'failed', 'the price moved'));
    await withTenant(app.db, ws, (tx) => raiseSwapAlert(tx, orderId, 'triggered'));
    const due = await deliverAll();
    expect(due.map((a) => [a.chatId, a.data])).toEqual([
      [
        chatId,
        {
          stage: 'placed',
          wallet: 'Trading',
          network: 'Arbitrum One',
          sold: '12.5',
          sellSymbol: 'USDC',
          minimum: '777',
          buySymbol: 'tokens',
          reason: null,
          order: null,
        },
      ],
      [chatId, expect.objectContaining({ stage: 'failed', reason: 'the price moved' })],
      [
        chatId,
        expect.objectContaining({
          stage: 'triggered',
          order: { kind: 'limit-sell', pricedSymbol: 'tokens', otherSymbol: 'USDC', trigger: '12500', seen: '12501.5' },
        }),
      ],
    ]);
  });
});
