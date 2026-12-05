import { queryAsOwner } from '@defigents/db/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SoftAuthenticator } from './support/authenticator.ts';
import {
  ceremony,
  errorCode,
  loginWithPasskey,
  newBootstrapToken,
  ORIGIN,
  setupAccount,
  startApp,
  TestClient,
  type TestApp,
} from './support/harness.ts';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});

afterAll(async () => {
  await t.close();
});

describe('first access with a bootstrap link', () => {
  it('creates the user, the workspace, a passkey and 10 recovery codes, and signs in', async () => {
    const { me, recoveryCodes } = await setupAccount(t.app, 'Alice');
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    for (const code of recoveryCodes) expect(code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    expect(me.user.displayName).toBe('Alice');
    expect(me.tenants).toEqual([expect.objectContaining({ name: 'Alice workspace', role: 'owner' })]);
    expect(me.session.method).toBe('setup');
    expect(me.session.reauthUntil).not.toBeNull();
  });

  it('a link works only once', async () => {
    const token = await newBootstrapToken();
    const client = new TestClient(t.app);
    const authenticator = new SoftAuthenticator(ORIGIN, 'localhost');
    const body = { token, displayName: 'Bob', workspaceName: 'Bob' };
    const first = ceremony(await client.post('/api/auth/setup/options', body));
    // Two ceremonies started from the same link: only the first to finish wins.
    const second = ceremony(await client.post('/api/auth/setup/options', body));
    const done = await client.post('/api/auth/setup/verify', {
      flowId: first.flowId,
      credential: authenticator.register(first.options),
    });
    expect(done.status).toBe(200);
    const late = await new TestClient(t.app).post('/api/auth/setup/verify', {
      flowId: second.flowId,
      credential: authenticator.register(second.options),
    });
    expect(errorCode(late)).toBe('INVALID_BOOTSTRAP_LINK');
    expect(errorCode(await client.post('/api/auth/setup/options', body))).toBe('INVALID_BOOTSTRAP_LINK');
  });

  it('refuses unknown and expired links', async () => {
    const client = new TestClient(t.app);
    const unknown = await client.post('/api/auth/setup/options', {
      token: 'x'.repeat(43),
      displayName: 'Eve',
      workspaceName: 'Eve',
    });
    expect(unknown.status).toBe(400);
    expect(errorCode(unknown)).toBe('INVALID_BOOTSTRAP_LINK');
    const expired = await client.post('/api/auth/setup/options', {
      token: await newBootstrapToken(-60_000), // well past: the database clock may run ahead of or behind the host
      displayName: 'Eve',
      workspaceName: 'Eve',
    });
    expect(errorCode(expired)).toBe('INVALID_BOOTSTRAP_LINK');
  });
});

describe('passkey login', () => {
  it('signs in without a username and opens a fresh session', async () => {
    const { authenticator, me: first } = await setupAccount(t.app, 'Carol');
    const client = await loginWithPasskey(t.app, authenticator);
    const me = await client.me();
    expect(me.user.id).toBe(first.user.id);
    expect(me.session.id).not.toBe(first.session.id);
    expect(me.session.method).toBe('passkey');
    // A normal login does not unlock sensitive actions.
    expect(me.session.reauthUntil).toBeNull();
  });

  it('rejects a passkey this server does not know', async () => {
    const stranger = new SoftAuthenticator(ORIGIN, 'localhost');
    stranger.register({
      challenge: 'AAAAAAAAAAAAAAAAAAAAAA',
      rp: { id: 'localhost' },
      user: { id: 'AAAAAAAAAAAAAAAAAAAAAA' },
    });
    const client = new TestClient(t.app);
    const start = ceremony(await client.post('/api/auth/login/options'));
    const done = await client.post('/api/auth/login/verify', {
      flowId: start.flowId,
      credential: stranger.authenticate(start.options),
    });
    expect(done.status).toBe(401);
    expect(errorCode(done)).toBe('PASSKEY_REJECTED');
    expect(client.sessionToken).toBeUndefined();
  });

  it('rejects a tampered signature and a passkey signed for another site', async () => {
    const { authenticator } = await setupAccount(t.app, 'Dan');
    const client = new TestClient(t.app);
    const start = ceremony(await client.post('/api/auth/login/options'));
    const credential = authenticator.authenticate(start.options);
    const signature = Buffer.from(credential.response.signature, 'base64url');
    signature[signature.length - 1] = (signature.at(-1) ?? 0) ^ 0xff;
    const tampered = {
      ...credential,
      response: { ...credential.response, signature: signature.toString('base64url') },
    };
    expect(errorCode(await client.post('/api/auth/login/verify', { flowId: start.flowId, credential: tampered }))).toBe(
      'PASSKEY_REJECTED',
    );

    const again = ceremony(await client.post('/api/auth/login/options'));
    const relayed = authenticator.authenticate(again.options, undefined, 'https://defigents.evil.example');
    expect(errorCode(await client.post('/api/auth/login/verify', { flowId: again.flowId, credential: relayed }))).toBe(
      'PASSKEY_REJECTED',
    );
  });

  it('a challenge can be used only once', async () => {
    const { authenticator } = await setupAccount(t.app, 'Erin');
    const client = new TestClient(t.app);
    const start = ceremony(await client.post('/api/auth/login/options'));
    const credential = authenticator.authenticate(start.options);
    expect((await client.post('/api/auth/login/verify', { flowId: start.flowId, credential })).status).toBe(200);
    const replay = await new TestClient(t.app).post('/api/auth/login/verify', { flowId: start.flowId, credential });
    expect(errorCode(replay)).toBe('INVALID_FLOW');
  });
});

describe('sessions', () => {
  it('requires a valid session cookie', async () => {
    const anonymous = new TestClient(t.app);
    expect(errorCode(await anonymous.get('/api/me'))).toBe('AUTH_REQUIRED');
    anonymous.sessionToken = 'not-a-token';
    expect((await anonymous.get('/api/me')).status).toBe(401);
    anonymous.sessionToken = 'A'.repeat(43);
    expect((await anonymous.get('/api/me')).status).toBe(401);
  });

  it('logout ends the session on the server, not just in the browser', async () => {
    const { client } = await setupAccount(t.app, 'Frank');
    const stolen = client.sessionToken;
    expect((await client.post('/api/auth/logout')).status).toBe(200);
    expect(client.sessionToken).toBeUndefined();
    const thief = new TestClient(t.app);
    thief.sessionToken = stolen;
    expect((await thief.get('/api/me')).status).toBe(401);
  });

  it('another session can be revoked from the security page', async () => {
    const { client, authenticator } = await setupAccount(t.app, 'Grace');
    const laptop = await loginWithPasskey(t.app, authenticator);
    const laptopSession = (await laptop.me()).session.id;
    const security = await client.get('/api/security');
    const sessions = (security.body as { sessions: { id: string; current: boolean }[] }).sessions;
    expect(sessions.map((s) => s.id)).toContain(laptopSession);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect((await client.delete(`/api/security/sessions/${laptopSession}`)).status).toBe(200);
    expect((await laptop.get('/api/me')).status).toBe(401);
    expect(errorCode(await client.delete(`/api/security/sessions/${laptopSession}`))).toBe('NOT_FOUND');
  });

  it('an idle or expired session is refused', async () => {
    const { client, me } = await setupAccount(t.app, 'Heidi');
    await queryAsOwner(
      inject('ownerUrl'),
      `UPDATE sessions SET idle_expires_at = now() - interval '1 second' WHERE id = $1`,
      [me.session.id],
    );
    expect((await client.get('/api/me')).status).toBe(401);
  });
});

describe('cross-site request forgery', () => {
  it('refuses state-changing requests from another origin or without Origin', async () => {
    const { client } = await setupAccount(t.app, 'Ivan');
    const evil = await client.request('POST', '/api/auth/logout', undefined, { origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect(errorCode(evil)).toBe('ORIGIN_REJECTED');
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: `__Host-dg_session=${client.sessionToken ?? ''}` },
    });
    expect(response.statusCode).toBe(403);
    // The session survived both attempts.
    expect((await client.get('/api/me')).status).toBe(200);
  });

  it('accepts only JSON bodies', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/recovery',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      payload: 'code=AAAA',
    });
    expect(response.statusCode).toBe(415);
  });
});
