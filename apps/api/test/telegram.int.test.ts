import type { TelegramLinkResponse, TelegramResponse } from '@defigents/api-contract';
import { linkTelegramChat } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorCode, loginWithPasskey, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

let t: TestApp;
let alice: Account;

beforeAll(async () => {
  t = await startApp({ telegramBot: 'DefigentsTestBot' });
  alice = await setupAccount(t.app, 'Alice');
});

afterAll(async () => {
  await t.close();
});

async function status(account: Account): Promise<TelegramResponse> {
  const response = await account.client.get('/api/security/telegram');
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as TelegramResponse;
}

async function newLink(account: Account): Promise<string> {
  const response = await account.client.post('/api/security/telegram/link');
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const { url, expiresAt } = response.body as TelegramLinkResponse;
  const minutes = (new Date(expiresAt).getTime() - Date.now()) / 60_000;
  expect(minutes).toBeGreaterThan(9);
  expect(minutes).toBeLessThanOrEqual(10);
  const parsed = new URL(url);
  expect(`${parsed.origin}${parsed.pathname}`).toBe('https://t.me/DefigentsTestBot');
  return parsed.searchParams.get('start') ?? '';
}

describe('Telegram chat for alerts', () => {
  it('links the chat that sends the code, which the user then sees and can mute', async () => {
    expect(await status(alice)).toEqual({ available: true, link: null });
    const code = await newLink(alice);
    expect(code).toMatch(/^[\w-]{43}$/u);

    // The worker receives `/start <code>` from the chat.
    expect(await linkTelegramChat(t.database.db, code, '7001', 'alice_tg')).toBe(alice.me.user.id);
    const linked = await status(alice);
    expect(linked.link).toMatchObject({ username: 'alice_tg', muted: [] });

    const muted = await alice.client.put('/api/security/telegram/muted', { muted: ['agents', 'agents'] });
    expect(muted.status, JSON.stringify(muted.body)).toBe(200);
    expect((await status(alice)).link?.muted).toEqual(['agents']);
  });

  it('a link works once, and a new link replaces the unused one', async () => {
    const used = await newLink(alice);
    const first = await newLink(alice);
    const second = await newLink(alice);
    expect(await linkTelegramChat(t.database.db, used, '7001', 'alice_tg')).toBeUndefined();
    expect(await linkTelegramChat(t.database.db, first, '7001', 'alice_tg')).toBeUndefined();
    expect(await linkTelegramChat(t.database.db, second, '7001', 'alice_tg')).toBe(alice.me.user.id);
    expect(await linkTelegramChat(t.database.db, second, '7001', 'alice_tg')).toBeUndefined();
  });

  it('other users never see the chat', async () => {
    const bob = await setupAccount(t.app, 'Bob');
    expect((await status(bob)).link).toBeNull();
    expect(errorCode(await bob.client.put('/api/security/telegram/muted', { muted: [] }))).toBe('NOT_FOUND');
    expect((await status(alice)).link).not.toBeNull();
  });

  it('creating a link needs a recent re-authentication; unlinking does not', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post('/api/security/telegram/link'))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await later.put('/api/security/telegram/muted', { muted: ['operator'] }))).toBeUndefined();

    expect((await later.delete('/api/security/telegram')).status).toBe(200);
    expect((await status(alice)).link).toBeNull();
  });

  it('refuses unknown categories', async () => {
    const response = await alice.client.put('/api/security/telegram/muted', { muted: ['prices'] });
    expect(errorCode(response)).toBe('INVALID_INPUT');
  });
});

describe('without a bot', () => {
  it('hides the card and refuses links', async () => {
    const plain = await startApp();
    try {
      const bob = await setupAccount(plain.app, 'Carol');
      expect((await bob.client.get('/api/security/telegram')).body).toEqual({ available: false, link: null });
      expect(errorCode(await bob.client.post('/api/security/telegram/link'))).toBe('TELEGRAM_DISABLED');
    } finally {
      await plain.close();
    }
  });
});
