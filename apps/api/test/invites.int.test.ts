import type { CreateInviteResponse, InvitesResponse, OperatorScansResponse } from '@defigents/api-contract';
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
  type TestApp,
} from './support/harness.ts';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});

afterAll(async () => {
  await t.close();
});

async function createInvite(client: TestClient, note?: string): Promise<CreateInviteResponse> {
  const response = await client.post('/api/invites', note === undefined ? {} : { note });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as CreateInviteResponse;
}

async function listInvites(client: TestClient): Promise<InvitesResponse> {
  const response = await client.get('/api/invites');
  expect(response.status).toBe(200);
  return response.body as InvitesResponse;
}

/** First access with the token of an invite link; returns the HTTP status of the first step. */
async function acceptInvite(url: string, name: string): Promise<{ status: number; client: TestClient }> {
  const token = new URL(url).hash.replace('#token=', '');
  const client = new TestClient(t.app);
  const authenticator = new SoftAuthenticator(ORIGIN, 'localhost');
  const options = await client.post('/api/auth/setup/options', {
    token,
    displayName: name,
    workspaceName: `${name} workspace`,
  });
  if (options.status !== 200) return { status: options.status, client };
  const start = ceremony(options);
  const done = await client.post('/api/auth/setup/verify', {
    flowId: start.flowId,
    credential: authenticator.register(start.options),
  });
  return { status: done.status, client };
}

describe('invites from the site', () => {
  let alice: Account;

  beforeAll(async () => {
    alice = await setupAccount(t.app, 'Alice');
  });

  it('an account created from the CLI link may invite; the link opens a separate account', async () => {
    expect(alice.me.canInvite).toBe(true);
    const { invite, url } = await createInvite(alice.client, 'Bob');
    expect(url.startsWith(`${ORIGIN}/setup#token=`)).toBe(true);
    expect(invite).toMatchObject({ note: 'Bob', status: 'pending', usedAt: null });

    const bob = await acceptInvite(url, 'Bob');
    expect(bob.status).toBe(200);
    const bobMe = await bob.client.me();
    expect(bobMe.canInvite).toBe(false);
    expect(bobMe.tenants.map((tenant) => tenant.id)).not.toContain(alice.me.tenants[0]?.id);
    expect(errorCode(await bob.client.post('/api/invites', {}))).toBe('FORBIDDEN');
    expect((await listInvites(bob.client)).allowed).toBe(false);

    // The operator page: the platform's own account sees every workspace's wallets, without addresses.
    expect(alice.me.operator).toBe(true);
    expect(bobMe.operator).toBe(false);
    const added = await bob.client.post(`/api/tenants/${bobMe.tenants[0]?.id ?? ''}/wallets`, {
      family: 'eip155',
      address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
      label: 'Bob main',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const scans = await alice.client.get('/api/operator/scans');
    expect(scans.status, JSON.stringify(scans.body)).toBe(200);
    const bobWallet = (scans.body as OperatorScansResponse).wallets.find((w) => w.label === 'Bob main');
    expect(bobWallet).toMatchObject({ workspace: 'Bob workspace', family: 'eip155', lastSnapshotAt: null });
    expect(JSON.stringify(scans.body).toLowerCase()).not.toContain('0xd8da6bf26964af9d7eed9e03e53415d37aa96045');
    expect(errorCode(await bob.client.get('/api/operator/scans'))).toBe('NOT_FOUND');
    const system = await alice.client.get('/api/operator/system');
    expect(system.status, JSON.stringify(system.body)).toBe(200);
    expect((system.body as { database: { sizeBytes: number } }).database.sizeBytes).toBeGreaterThan(0);
    expect(errorCode(await bob.client.get('/api/operator/system'))).toBe('NOT_FOUND');

    const listed = (await listInvites(alice.client)).invites.find((i) => i.id === invite.id);
    expect(listed?.status).toBe('used');
    expect((await acceptInvite(url, 'Mallory')).status).toBe(400);
  });

  it('a revoked invite no longer works; revoking needs no re-authentication', async () => {
    const { invite, url } = await createInvite(alice.client);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect((await later.delete(`/api/invites/${invite.id}`)).status).toBe(200);
    expect(errorCode(await later.delete(`/api/invites/${invite.id}`))).toBe('NOT_FOUND');
    expect((await acceptInvite(url, 'Eve')).status).toBe(400);
    const listed = (await listInvites(later)).invites.find((i) => i.id === invite.id);
    expect(listed?.status).toBe('revoked');
  });

  it('creating an invite requires a recent re-authentication', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post('/api/invites', {}))).toBe('REAUTH_REQUIRED');
  });

  it('limits the open invites per account', async () => {
    const carol = await setupAccount(t.app, 'Carol');
    const { maxPending } = await listInvites(carol.client);
    for (let i = 0; i < maxPending; i++) await createInvite(carol.client);
    const refused = await carol.client.post('/api/invites', {});
    expect(refused.status).toBe(409);
    expect(errorCode(refused)).toBe('INVITE_LIMIT');
  });
});
