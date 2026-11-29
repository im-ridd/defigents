import type { AuditResponse, PasskeySummary, SecurityResponse } from '@defigents/api-contract';
import { queryAsOwner } from '@defigents/db/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SoftAuthenticator } from './support/authenticator.ts';
import {
  ceremony,
  errorCode,
  loginWithPasskey,
  ORIGIN,
  reauthenticate,
  setupAccount,
  startApp,
  TestClient,
  type TestClient as Client,
  type TestApp,
} from './support/harness.ts';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});

afterAll(async () => {
  await t.close();
});

async function security(client: Client): Promise<SecurityResponse> {
  const response = await client.get('/api/security');
  expect(response.status).toBe(200);
  return response.body as SecurityResponse;
}

async function addPasskey(client: Client, authenticator: SoftAuthenticator, name: string): Promise<PasskeySummary> {
  const start = ceremony(await client.post('/api/security/passkeys/options'));
  const done = await client.post('/api/security/passkeys/verify', {
    flowId: start.flowId,
    name,
    credential: authenticator.register(start.options),
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return done.body as PasskeySummary;
}

describe('re-authentication for sensitive actions', () => {
  it('is required after a normal login and lasts a few minutes', async () => {
    const { authenticator } = await setupAccount(t.app, 'Alice');
    const client = await loginWithPasskey(t.app, authenticator);
    const refused = await client.post('/api/security/recovery-codes');
    expect(refused.status).toBe(403);
    expect(errorCode(refused)).toBe('REAUTH_REQUIRED');

    const reauth = await reauthenticate(client, authenticator);
    expect(reauth.status).toBe(200);
    const { reauthUntil } = reauth.body as { reauthUntil: string };
    const minutes = (Date.parse(reauthUntil) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(4);
    expect(minutes).toBeLessThanOrEqual(5);
    expect((await client.me()).session.reauthUntil).toBe(reauthUntil);
    expect((await client.post('/api/security/recovery-codes')).status).toBe(200);
  });

  it('expires', async () => {
    const { client, me } = await setupAccount(t.app, 'Bob');
    await queryAsOwner(
      inject('ownerUrl'),
      `UPDATE sessions SET reauth_at = now() - interval '6 minutes' WHERE id = $1`,
      [me.session.id],
    );
    expect(errorCode(await client.post('/api/security/recovery-codes'))).toBe('REAUTH_REQUIRED');
  });

  it('a ceremony started in one session cannot be completed in another', async () => {
    const { client, authenticator } = await setupAccount(t.app, 'Carol');
    const other = await loginWithPasskey(t.app, authenticator);
    const start = ceremony(await client.post('/api/auth/reauth/options'));
    const hijack = await other.post('/api/auth/reauth/verify', {
      flowId: start.flowId,
      credential: authenticator.authenticate(start.options),
    });
    expect(errorCode(hijack)).toBe('INVALID_FLOW');
  });

  it("only accepts the user's own passkeys", async () => {
    const alice = await setupAccount(t.app, 'Dave');
    const mallory = await setupAccount(t.app, 'Mallory');
    const start = ceremony(await alice.client.post('/api/auth/reauth/options'));
    // Mallory's authenticator signs the challenge Alice's session asked for.
    const rawOptions = { ...start.options, allowCredentials: [] };
    const response = await alice.client.post('/api/auth/reauth/verify', {
      flowId: start.flowId,
      credential: mallory.authenticator.authenticate(rawOptions),
    });
    expect(errorCode(response)).toBe('PASSKEY_REJECTED');
  });
});

describe('passkey management', () => {
  it('adds a second passkey that can sign in, then removes passkeys but never the last one', async () => {
    const { client, authenticator } = await setupAccount(t.app, 'Erin');
    const phone = new SoftAuthenticator(ORIGIN, 'localhost');
    const added = await addPasskey(client, phone, 'Telefono');
    expect(added).toMatchObject({ name: 'Telefono', deviceType: 'multiDevice', backedUp: true });

    const fromPhone = await loginWithPasskey(t.app, phone);
    expect((await fromPhone.me()).user.id).toBe((await client.me()).user.id);

    const before = await security(client);
    expect(before.passkeys.map((p) => p.name)).toEqual(['Passkey principale', 'Telefono']);
    const [first, second] = before.passkeys;
    expect((await client.delete(`/api/security/passkeys/${first?.id ?? ''}`)).status).toBe(200);
    const last = await client.delete(`/api/security/passkeys/${second?.id ?? ''}`);
    expect(last.status).toBe(409);
    expect(errorCode(last)).toBe('LAST_PASSKEY');

    // The removed passkey can no longer sign in.
    const login = new TestClient(t.app);
    const start = ceremony(await login.post('/api/auth/login/options'));
    const response = await login.post('/api/auth/login/verify', {
      flowId: start.flowId,
      credential: authenticator.authenticate(start.options),
    });
    expect(errorCode(response)).toBe('PASSKEY_REJECTED');

    const events = (await security(client)).events.map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(['account.created', 'passkey.added', 'passkey.removed']));
  });

  it('cannot remove passkeys of another user', async () => {
    const victim = await setupAccount(t.app, 'Frank');
    const attacker = await setupAccount(t.app, 'Oscar');
    const victimPasskey = (await security(victim.client)).passkeys[0]?.id ?? '';
    await addPasskey(attacker.client, new SoftAuthenticator(ORIGIN, 'localhost'), 'extra');
    const response = await attacker.client.delete(`/api/security/passkeys/${victimPasskey}`);
    expect(errorCode(response)).toBe('NOT_FOUND');
    expect((await security(victim.client)).passkeys).toHaveLength(1);
  });

  it('adding a passkey needs re-authentication', async () => {
    const { authenticator } = await setupAccount(t.app, 'Grace');
    const client = await loginWithPasskey(t.app, authenticator);
    expect(errorCode(await client.post('/api/security/passkeys/options'))).toBe('REAUTH_REQUIRED');
  });
});

describe('recovery codes', () => {
  it('sign in once each, typed loosely, and unlock sensitive actions to add a new passkey', async () => {
    const { recoveryCodes, me } = await setupAccount(t.app, 'Heidi');
    const code = recoveryCodes[0] ?? '';
    const client = new TestClient(t.app);
    const typed = ` ${code.replaceAll('-', ' ').toLowerCase().replaceAll('0', 'o')} `;
    expect((await client.post('/api/auth/recovery', { code: typed })).status).toBe(200);
    const session = await client.me();
    expect(session.user.id).toBe(me.user.id);
    expect(session.session.method).toBe('recovery');
    expect(session.session.reauthUntil).not.toBeNull();
    await addPasskey(client, new SoftAuthenticator(ORIGIN, 'localhost'), 'Nuovo portatile');
    expect((await security(client)).recoveryCodesRemaining).toBe(9);

    const reuse = await new TestClient(t.app).post('/api/auth/recovery', { code });
    expect(reuse.status).toBe(401);
    expect(errorCode(reuse)).toBe('INVALID_RECOVERY_CODE');
  });

  it('regenerating them invalidates the old ones', async () => {
    const { client, recoveryCodes } = await setupAccount(t.app, 'Ivan');
    const response = await client.post('/api/security/recovery-codes');
    const fresh = (response.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[0]);
    expect(errorCode(await new TestClient(t.app).post('/api/auth/recovery', { code: recoveryCodes[1] }))).toBe(
      'INVALID_RECOVERY_CODE',
    );
    expect((await new TestClient(t.app).post('/api/auth/recovery', { code: fresh[0] })).status).toBe(200);
  });
});

describe('workspace audit log', () => {
  it('shows the workspace history with a verified hash chain', async () => {
    const { client, me } = await setupAccount(t.app, 'Judy');
    const tenantId = me.tenants[0]?.id ?? '';
    const response = await client.get(`/api/tenants/${tenantId}/audit`);
    expect(response.status).toBe(200);
    const audit = response.body as AuditResponse;
    expect(audit.chain).toEqual({ intact: true, brokenAt: null });
    expect(audit.entries).toEqual([
      expect.objectContaining({ seq: '1', action: 'workspace.created', actorUserId: me.user.id }),
    ]);
  });

  it('is invisible to non-members', async () => {
    const owner = await setupAccount(t.app, 'Karl');
    const outsider = await setupAccount(t.app, 'Liam');
    const response = await outsider.client.get(`/api/tenants/${owner.me.tenants[0]?.id ?? ''}/audit`);
    expect(response.status).toBe(404);
  });
});

describe('API surface', () => {
  it('limits sign-in attempts per IP', async () => {
    const limited = await startApp({ authRateLimitPerMinute: 3 });
    try {
      const client = new TestClient(limited.app);
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await client.post('/api/auth/login/options')).status);
      expect(statuses).toEqual([200, 200, 200, 429]);
      expect(errorCode(await client.post('/api/auth/login/options'))).toBe('RATE_LIMITED');
    } finally {
      await limited.close();
    }
  });

  it('answers unknown routes and invalid input with the uniform error body', async () => {
    const client = new TestClient(t.app);
    expect(await client.get('/api/nope')).toEqual({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'Risorsa non trovata' } },
    });
    const invalid = await client.post('/api/auth/recovery', { code: 42 });
    expect(invalid.status).toBe(400);
    expect(errorCode(invalid)).toBe('INVALID_INPUT');
  });

  it('publishes health and, outside production, the OpenAPI document', async () => {
    const client = new TestClient(t.app);
    expect(await client.get('/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
    const openapi = await client.get('/api/openapi.json');
    expect(openapi.status).toBe(200);
    expect(Object.keys((openapi.body as { paths: object }).paths)).toEqual(
      expect.arrayContaining(['/api/auth/login/options', '/api/me', '/api/tenants/{tenantId}/audit']),
    );
  });
});
