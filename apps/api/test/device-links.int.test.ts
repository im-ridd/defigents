import type { DeviceLinkResponse, SecurityResponse } from '@defigents/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftAuthenticator } from './support/authenticator.ts';
import {
  ceremony,
  errorCode,
  loginWithPasskey,
  ORIGIN,
  setupAccount,
  startApp,
  TestClient,
  type Account,
  type ApiResponse,
  type TestApp,
} from './support/harness.ts';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});

afterAll(async () => {
  await t.close();
});

async function createLink(client: TestClient): Promise<string> {
  const response = await client.post('/api/security/device-links');
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const { url, expiresAt } = response.body as DeviceLinkResponse;
  expect(url.startsWith(`${ORIGIN}/link#token=`)).toBe(true);
  const minutes = (new Date(expiresAt).getTime() - Date.now()) / 60_000;
  expect(minutes).toBeGreaterThan(9);
  expect(minutes).toBeLessThanOrEqual(10);
  return url;
}

const tokenOf = (url: string): string => new URL(url).hash.replace('#token=', '');

/** The new device opens the link and creates its own passkey. */
async function openOnNewDevice(
  url: string,
  authenticator: SoftAuthenticator,
): Promise<{ client: TestClient; response: ApiResponse }> {
  const client = new TestClient(t.app);
  const options = await client.post('/api/auth/device-link/options', { token: tokenOf(url) });
  if (options.status !== 200) return { client, response: options };
  const start = ceremony(options);
  const response = await client.post('/api/auth/device-link/verify', {
    flowId: start.flowId,
    name: 'Phone',
    credential: authenticator.register(start.options),
  });
  return { client, response };
}

describe('adding a device with a link', () => {
  let alice: Account;

  beforeAll(async () => {
    alice = await setupAccount(t.app, 'Alice');
  });

  it('the new device gets its own passkey and is signed in to the same account', async () => {
    const phone = new SoftAuthenticator(ORIGIN, 'localhost');
    const url = await createLink(alice.client);
    const { client, response } = await openOnNewDevice(url, phone);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const me = await client.me();
    expect(me.user.id).toBe(alice.me.user.id);
    expect(me.session.method).toBe('device-link');
    expect(me.session.reauthUntil).toBeNull();

    const security = (await alice.client.get('/api/security')).body as SecurityResponse;
    expect(security.passkeys.map((p) => p.name)).toContain('Phone');
    expect(security.events.map((e) => e.type)).toContain('login.device-link');

    // From now on the phone signs in with its own passkey.
    const again = await loginWithPasskey(t.app, phone);
    expect((await again.me()).user.id).toBe(alice.me.user.id);
  });

  it('a link works once, and a new link replaces the unused one', async () => {
    const first = await createLink(alice.client);
    const second = await createLink(alice.client);
    const stale = await openOnNewDevice(first, new SoftAuthenticator(ORIGIN, 'localhost'));
    expect(errorCode(stale.response)).toBe('INVALID_DEVICE_LINK');

    expect((await openOnNewDevice(second, new SoftAuthenticator(ORIGIN, 'localhost'))).response.status).toBe(200);
    const reused = await openOnNewDevice(second, new SoftAuthenticator(ORIGIN, 'localhost'));
    expect(errorCode(reused.response)).toBe('INVALID_DEVICE_LINK');
  });

  it('creating a link requires a recent re-authentication, also on the newly added device', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post('/api/security/device-links'))).toBe('REAUTH_REQUIRED');

    const phone = await openOnNewDevice(await createLink(alice.client), new SoftAuthenticator(ORIGIN, 'localhost'));
    expect(errorCode(await phone.client.post('/api/security/device-links'))).toBe('REAUTH_REQUIRED');
  });

  it('refuses unknown tokens', async () => {
    const client = new TestClient(t.app);
    const response = await client.post('/api/auth/device-link/options', { token: 'x'.repeat(43) });
    expect(errorCode(response)).toBe('INVALID_DEVICE_LINK');
  });
});
