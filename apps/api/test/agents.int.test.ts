import type {
  AgentsStatusResponse,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  HistoryResponse,
  ManagedWalletsResponse,
  ManagedWalletView,
  OperatorSignerResponse,
  PortfolioResponse,
  WalletListResponse,
  WalletSummary,
  WithdrawalAddressesResponse,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { queryAsOwner } from '@defigents/db/testing';
import type { LookAtWalletData, WalletJobData } from '@defigents/jobs';
import { createTelegramLinkCode, dueAlerts, linkTelegramChat, schema, withTenant, withUser } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fakeAddresses, FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  reauthenticate,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const PASSPHRASE = 'correct horse battery staple, twice';
const NEXT_PASSPHRASE = 'a different and longer platform passphrase';
const IMPORTED_PHRASE = 'phrase one two three four five six seven eight nine ten eleven twelve';

const signer = new FakeSigner();
const requested: WalletJobData[] = [];
const trigger = {
  request: (ref: WalletJobData) => {
    requested.push(ref);
    return Promise.resolve();
  },
  refresh: () => Promise.resolve(),
  checkExchange: () => Promise.resolve(),
};
const looks: LookAtWalletData[] = [];
const walletLooker = {
  look: (data: LookAtWalletData) => {
    looks.push(data);
    return Promise.resolve({ holdings: 'seen', changed: false, pricedAt: null, read: 2 });
  },
};
let t: TestApp;
let alice: Account;
let tenant: string;
let bob: TestClient;

const agents = (): string => `/api/tenants/${tenant}/agents`;
const wallets = (): string => `${agents()}/wallets`;

async function auditLog(): Promise<{ action: string; target: string | null; data: unknown }[]> {
  return withTenant(t.database.db, { tenantId: tenant }, (tx) =>
    tx
      .select({ action: schema.auditLog.action, target: schema.auditLog.target, data: schema.auditLog.data })
      .from(schema.auditLog)
      .orderBy(schema.auditLog.seq),
  );
}

async function walletRows(): Promise<(typeof schema.managedWallets.$inferSelect)[]> {
  return withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.select().from(schema.managedWallets));
}

/** The workspace's read wallets that carry the given addresses, linked or not. */
async function readWallets(addresses: readonly (string | null)[]): Promise<(typeof schema.wallets.$inferSelect)[]> {
  const rows = await withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.select().from(schema.wallets));
  const wanted = new Set(addresses.filter((a) => a !== null).map((a) => a.toLowerCase()));
  return rows.filter((w) => wanted.has(w.address.toLowerCase()));
}

function expectOk(response: ApiResponse): void {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
}

async function createWallet(name = 'Trading one'): Promise<CreatedManagedWalletResponse> {
  const response = await alice.client.post(wallets(), { name, goal: 'trading' });
  expectOk(response);
  return response.body as CreatedManagedWalletResponse;
}

function rightAnswers(created: CreatedManagedWalletResponse): { position: number; word: string }[] {
  const words = created.phrase.split(' ');
  return created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' }));
}

async function confirmedWallet(name: string): Promise<ManagedWalletView> {
  const created = await createWallet(name);
  const response = await alice.client.post(`${wallets()}/${created.wallet.id}/confirm`, {
    answers: rightAnswers(created),
  });
  expectOk(response);
  return response.body as ManagedWalletView;
}

beforeAll(async () => {
  t = await startApp({}, { signer, snapshotTrigger: trigger, walletLooker });
  alice = await setupAccount(t.app, 'Alice agents');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob agents')).client;
});

afterAll(async () => {
  await t.close();
});

describe('turning Agents on (ADR 0040)', () => {
  it('starts off, with the signer paused until the operator sets it up', async () => {
    const response = await alice.client.get(agents());
    expectOk(response);
    expect(response.body).toEqual({
      enabled: false,
      activatedAt: null,
      acceptedNotice: null,
      currentNotice: 1,
      signer: 'paused',
      canManage: true,
      pausedAt: null,
    } satisfies AgentsStatusResponse);
  });

  it('refuses wallets before it is on, and an outdated notice', async () => {
    expect(errorCode(await alice.client.post(wallets(), { name: 'x', goal: 'trading' }))).toBe('AGENTS_NOT_ENABLED');
    expect(errorCode(await alice.client.post(`${agents()}/activate`, { noticeVersion: 99 }))).toBe('NOTICE_OUTDATED');
  });

  it('turns on with the current notice and records it', async () => {
    const response = await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 });
    expectOk(response);
    expect(response.body).toMatchObject({ enabled: true, acceptedNotice: 1 });
    expect((await auditLog()).map((e) => e.action)).toContain('agents.enabled');
  });

  it('hides another workspace entirely', async () => {
    expect(errorCode(await bob.get(agents()))).toBe('NOT_FOUND');
    expect(errorCode(await bob.get(wallets()))).toBe('NOT_FOUND');
  });

  it('answers are never cached', async () => {
    const raw = await alice.client.getRaw(agents());
    expect(raw.headers['cache-control']).toBe('no-store');
  });
});

describe('the signer on the operator page (ADR 0041)', () => {
  const signerUrl = '/api/operator/signer';

  it('exists only for the operator', async () => {
    expect(((await alice.client.get(signerUrl)).body as OperatorSignerResponse).state).toBe('uninitialized');
    expect(errorCode(await bob.get(signerUrl))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(`${signerUrl}/lock`, {}))).toBe('NOT_FOUND');
  });

  it('asks for a long passphrase and a fresh passkey check to set it up', async () => {
    expect(errorCode(await alice.client.post(`${signerUrl}/initialize`, { passphrase: 'too short' }))).toBe(
      'INVALID_INPUT',
    );
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${signerUrl}/initialize`, { passphrase: PASSPHRASE }))).toBe('REAUTH_REQUIRED');
    const response = await alice.client.post(`${signerUrl}/initialize`, { passphrase: PASSPHRASE });
    expectOk(response);
    expect(response.body).toEqual({ state: 'unlocked' });
    expect(errorCode(await alice.client.post(`${signerUrl}/initialize`, { passphrase: PASSPHRASE }))).toBe(
      'ALREADY_INITIALIZED',
    );
  });

  it('locks without a passkey check, unlocks only with one and the right passphrase', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect((await later.post(`${signerUrl}/lock`, {})).body).toEqual({ state: 'locked' });
    expect(((await alice.client.get(agents())).body as AgentsStatusResponse).signer).toBe('paused');
    expect(errorCode(await later.post(`${signerUrl}/unlock`, { passphrase: PASSPHRASE }))).toBe('REAUTH_REQUIRED');
    expectOk(await reauthenticate(later, alice.authenticator));
    expect(errorCode(await later.post(`${signerUrl}/unlock`, { passphrase: 'wrong passphrase' }))).toBe(
      'WRONG_PASSPHRASE',
    );
    expect((await later.post(`${signerUrl}/unlock`, { passphrase: PASSPHRASE })).body).toEqual({ state: 'unlocked' });
    expect(((await alice.client.get(agents())).body as AgentsStatusResponse).signer).toBe('ready');
  });

  it('changes the passphrase and records every platform event without it', async () => {
    const response = await alice.client.post(`${signerUrl}/passphrase`, {
      current: PASSPHRASE,
      next: NEXT_PASSPHRASE,
    });
    expectOk(response);
    expect(signer.passphrase).toBe(NEXT_PASSPHRASE);
    const log = await auditLog();
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'signer.initialized',
        'signer.locked',
        'signer.unlock_failed',
        'signer.unlocked',
        'signer.passphrase_changed',
      ]),
    );
    expect(JSON.stringify(log)).not.toContain(PASSPHRASE);
    expect(JSON.stringify(log)).not.toContain(NEXT_PASSPHRASE);
  });
});

describe('creating a managed wallet', () => {
  it('shows the phrase once and hides the addresses until two words are confirmed', async () => {
    const created = await createWallet();
    expect(created.phrase.split(' ')).toHaveLength(24);
    expect(created.wallet).toMatchObject({
      state: 'pending',
      origin: 'created',
      evmAddress: null,
      solanaAddress: null,
    });
    const listed = (await alice.client.get(wallets())).body as ManagedWalletsResponse;
    const pending = listed.wallets.find((w) => w.id === created.wallet.id);
    expect(pending).toMatchObject({ state: 'pending', evmAddress: null });
    expect(JSON.stringify(listed)).not.toContain(created.phrase);

    const confirm = `${wallets()}/${created.wallet.id}/confirm`;
    const wrong = rightAnswers(created).map((a) => ({ ...a, word: 'zulu' }));
    expect(errorCode(await alice.client.post(confirm, { answers: wrong }))).toBe('WRONG_WORDS');
    const response = await alice.client.post(confirm, { answers: rightAnswers(created) });
    expectOk(response);
    const active = response.body as ManagedWalletView;
    expect(active.state).toBe('active');
    expect(active.evmAddress).toMatch(/^0x[0-9a-f]{40}$/);
    expect(active.solanaAddress).not.toBeNull();
    expect(errorCode(await alice.client.post(confirm, { answers: rightAnswers(created) }))).toBe('WALLET_STATE');

    const log = await auditLog();
    expect(log.filter((e) => e.target === created.wallet.id).map((e) => e.action)).toEqual([
      'managed_wallet.created',
      'managed_wallet.confirmed',
    ]);
    expect(JSON.stringify(log)).not.toContain(created.phrase);
  });

  it('asks for a fresh passkey check to create, not to confirm', async () => {
    const created = await createWallet('Before the check expires');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(wallets(), { name: 'x', goal: 'airdrops' }))).toBe('REAUTH_REQUIRED');
    expectOk(await later.post(`${wallets()}/${created.wallet.id}/confirm`, { answers: rightAnswers(created) }));
  });

  it('discards a pending wallet without a passkey check, deletes an active one only after one', async () => {
    const created = await createWallet('Thrown away');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expectOk(await later.delete(`${wallets()}/${created.wallet.id}`));
    expect((await walletRows()).map((w) => w.id)).not.toContain(created.wallet.id);

    const active = await confirmedWallet('Deleted later');
    expect(errorCode(await later.delete(`${wallets()}/${active.id}`))).toBe('REAUTH_REQUIRED');
    expect((await walletRows()).map((w) => w.id)).toContain(active.id);
    expectOk(await reauthenticate(later, alice.authenticator));
    expectOk(await later.delete(`${wallets()}/${active.id}`));
    expect((await walletRows()).map((w) => w.id)).not.toContain(active.id);
    expect(errorCode(await later.delete(`${wallets()}/${active.id}`))).toBe('NOT_FOUND');
    const log = (await auditLog()).filter((e) => e.target === active.id);
    expect(log.at(-1)).toMatchObject({
      action: 'managed_wallet.deleted',
      data: { name: 'Deleted later', origin: 'created' },
    });
  });

  it('discards a wallet not confirmed within 30 minutes', async () => {
    const created = await createWallet('Forgotten');
    const longAgo = new Date(Date.now() - 31 * 60_000);
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .update(schema.managedWallets)
        .set({ createdAt: longAgo })
        .where(eq(schema.managedWallets.id, created.wallet.id)),
    );
    const confirm = await alice.client.post(`${wallets()}/${created.wallet.id}/confirm`, {
      answers: rightAnswers(created),
    });
    expect(errorCode(confirm)).toBe('NOT_FOUND');
    expect((await walletRows()).map((w) => w.id)).not.toContain(created.wallet.id);
    const discarded = (await auditLog()).find(
      (e) => e.target === created.wallet.id && e.action === 'managed_wallet.discarded',
    );
    expect(discarded?.data).toEqual({ reason: 'expired' });
  });

  it('leaves no wallet behind when the signer is locked', async () => {
    const before = (await walletRows()).length;
    await signer.lock();
    expect(errorCode(await alice.client.post(wallets(), { name: 'Locked', goal: 'other' }))).toBe('SIGNER_LOCKED');
    expect(await walletRows()).toHaveLength(before);
    signer.stateNow = 'unlocked';
  });
});

describe('importing a managed wallet', () => {
  it('refuses what is not a phrase or a key, leaving nothing behind', async () => {
    const before = (await walletRows()).length;
    const response = await alice.client.post(`${wallets()}/import`, { name: 'Bad', goal: 'other', secret: 'hello' });
    expect(errorCode(response)).toBe('INVALID_SECRET');
    expect(await walletRows()).toHaveLength(before);
  });

  it('is active at once, and the same wallet cannot come in twice', async () => {
    const body = { name: 'From MetaMask', goal: 'airdrops', secret: IMPORTED_PHRASE };
    const response = await alice.client.post(`${wallets()}/import`, body);
    expectOk(response);
    const imported = response.body as ManagedWalletView;
    expect(imported).toMatchObject({ state: 'active', origin: 'imported', goal: 'airdrops' });
    expect(imported.evmAddress).not.toBeNull();
    const before = (await walletRows()).length;
    expect(errorCode(await alice.client.post(`${wallets()}/import`, body))).toBe('WALLET_EXISTS');
    expect(await walletRows()).toHaveLength(before);

    const event = (await auditLog()).find((e) => e.target === imported.id);
    expect(event).toMatchObject({
      action: 'managed_wallet.imported',
      data: { kind: 'mnemonic', networks: ['evm', 'solana'] },
    });
    expect(JSON.stringify(await auditLog())).not.toContain(IMPORTED_PHRASE);
  });

  it('takes a single EVM key for one network only', async () => {
    const secret = `0x${'ab'.repeat(32)}`;
    const response = await alice.client.post(`${wallets()}/import`, { name: 'One key', goal: 'trading', secret });
    expectOk(response);
    expect(response.body).toMatchObject({ solanaAddress: null });
  });
});

describe('exporting and editing a managed wallet', () => {
  it('exports only an active wallet, after a fresh passkey check, and records the export', async () => {
    const created = await createWallet('Not yet');
    expect(errorCode(await alice.client.post(`${wallets()}/${created.wallet.id}/export`))).toBe('WALLET_STATE');

    const active = await confirmedWallet('To export');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${wallets()}/${active.id}/export`))).toBe('REAUTH_REQUIRED');
    const response = await alice.client.post(`${wallets()}/${active.id}/export`);
    expectOk(response);
    const { secret } = response.body as { secret: string };
    expect(secret.split(' ')).toHaveLength(24);

    const listed = (await alice.client.get(wallets())).body as ManagedWalletsResponse;
    expect(listed.wallets.find((w) => w.id === active.id)?.lastExportedAt).not.toBeNull();
    const log = await auditLog();
    expect(log.filter((e) => e.target === active.id).map((e) => e.action)).toContain('managed_wallet.exported');
    expect(JSON.stringify(log)).not.toContain(secret);
  });

  it('renames freely, changes the goal only after a fresh passkey check', async () => {
    const active = await confirmedWallet('Old name');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const renamed = await later.patch(`${wallets()}/${active.id}`, { name: 'New name' });
    expect(renamed.body).toMatchObject({ name: 'New name', goal: 'trading' });
    expect(errorCode(await later.patch(`${wallets()}/${active.id}`, { goal: 'funding' }))).toBe('REAUTH_REQUIRED');
    expectOk(await reauthenticate(later, alice.authenticator));
    expect((await later.patch(`${wallets()}/${active.id}`, { goal: 'funding' })).body).toMatchObject({
      goal: 'funding',
    });
    const actions = (await auditLog()).filter((e) => e.target === active.id).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['managed_wallet.renamed', 'managed_wallet.goal_changed']));
    expect(errorCode(await later.patch(`${wallets()}/${active.id}`, {}))).toBe('INVALID_INPUT');
  });
});

describe('the read wallets of a managed wallet (1b)', () => {
  it('get one per network once active, carrying its name, and a snapshot right away', async () => {
    const created = await createWallet('Linked');
    const pendingRow = (await walletRows()).find((w) => w.id === created.wallet.id);
    expect(await readWallets([pendingRow?.evmAddress ?? null])).toHaveLength(0);

    const active = await confirmedWallet('Linked twice');
    const linked = await readWallets([active.evmAddress, active.solanaAddress]);
    expect(linked.map((w) => [w.namespace, w.kind, w.label, w.managedWalletId])).toEqual(
      expect.arrayContaining([
        ['eip155', 'execution', 'Linked twice', active.id],
        ['solana', 'execution', 'Linked twice', active.id],
      ]),
    );
    expect(linked).toHaveLength(2);
    expect(linked.find((w) => w.namespace === 'eip155')?.address).toBe(active.evmAddress?.toLowerCase());
    for (const w of linked) expect(requested).toContainEqual({ tenantId: tenant, walletId: w.id });
  });

  it('takes over an address already followed, history and all, and gives it back when deleted', async () => {
    const secret = 'phrase followed before thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
    const { evm } = fakeAddresses(secret, 'both');
    const added = await alice.client.post(`/api/tenants/${tenant}/wallets`, {
      family: 'eip155',
      address: evm,
      label: 'My old wallet',
      tags: [],
    });
    expect(added.status).toBe(201);
    const followed = added.body as WalletSummary;

    const response = await alice.client.post(`${wallets()}/import`, { name: 'Adopted', goal: 'trading', secret });
    expectOk(response);
    const imported = response.body as ManagedWalletView;
    const linked = await readWallets([imported.evmAddress, imported.solanaAddress]);
    expect(linked).toHaveLength(2);
    // The same row, so its snapshots and transactions stay with it; the user's label is kept.
    expect(linked.find((w) => w.namespace === 'eip155')).toMatchObject({
      id: followed.id,
      kind: 'execution',
      label: 'My old wallet',
      managedWalletId: imported.id,
    });
    expect((await auditLog()).find((e) => e.target === followed.id && e.action === 'wallet.adopted')).toMatchObject({
      action: 'wallet.adopted',
      data: { managedWalletId: imported.id },
    });

    expectOk(await alice.client.delete(`${wallets()}/${imported.id}`));
    const released = await readWallets([imported.evmAddress, imported.solanaAddress]);
    expect(released.map((w) => [w.kind, w.managedWalletId])).toEqual([
      ['read-only', null],
      ['read-only', null],
    ]);
    expect(released.map((w) => w.id)).toContain(followed.id);
    const actions = (await auditLog()).filter((e) => e.action === 'wallet.released').map((e) => e.target);
    expect(actions).toEqual(expect.arrayContaining(released.map((w) => w.id)));
  });

  it('follow the name of the managed wallet', async () => {
    const active = await confirmedWallet('Before');
    expectOk(await alice.client.patch(`${wallets()}/${active.id}`, { name: 'After' }));
    const linked = await readWallets([active.evmAddress, active.solanaAddress]);
    expect(linked.map((w) => w.label)).toEqual(['After', 'After']);
  });
});

describe('a managed wallet read live (ADR 0052)', () => {
  it('asks the worker about its read wallets, for the members of its workspace only', async () => {
    const wallet = await confirmedWallet('Live one');
    const live = `${wallets()}/${wallet.id}/live`;
    const response = await alice.client.post(live, { full: true });
    expectOk(response);
    expect(response.body).toEqual({ live: true, holdings: 'seen', changed: false, pricedAt: null });
    const readers = (await readWallets([wallet.evmAddress, wallet.solanaAddress])).map((w) => w.id);
    expect(looks).toHaveLength(1);
    expect(looks[0]).toMatchObject({ tenantId: tenant, full: true });
    expect(new Set(looks[0]?.walletIds)).toEqual(new Set(readers));

    expect(errorCode(await bob.post(live, {}))).toBe('NOT_FOUND');
    const own = (await bob.me()).tenants[0]?.id ?? '';
    expect(errorCode(await bob.post(`/api/tenants/${own}/agents/wallets/${wallet.id}/live`, {}))).toBe('NOT_FOUND');
    expect(looks).toHaveLength(1);
  });
});

describe('the portfolio apart from the wallets of Agents (1b-2)', () => {
  /** A token of this test only, so that other files' prices never change its value. */
  const TOKEN = 'eip155:1/erc20:0x00000000000000000000000000000000000a6e75';

  async function holds(walletId: string, tokens: bigint): Promise<void> {
    const owner = inject('ownerUrl');
    const ts = new Date().toISOString();
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshot_runs (tenant_id, wallet_id, ts, covered) VALUES ($1, $2, $3, '{eip155:1}')`,
      [tenant, walletId, ts],
    );
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshots (tenant_id, wallet_id, asset_id, ts, raw, decimals, source)
       VALUES ($1, $2, $3, $4, $5, 18, 'test')`,
      [tenant, walletId, TOKEN, ts, (tokens * 10n ** 18n).toString()],
    );
  }

  async function portfolio(query: string): Promise<PortfolioResponse> {
    const response = await alice.client.get(`/api/tenants/${tenant}/portfolio${query}`);
    expectOk(response);
    return response.body as PortfolioResponse;
  }

  it('counts the wallets of Agents only in their own group, and keeps them out of Manage wallets', async () => {
    const owner = inject('ownerUrl');
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, name, decimals, spam, source)
       VALUES ($1, 'eip155:1', 'AGT', 'Agents test token', 18, false, 'test') ON CONFLICT (id) DO NOTHING`,
      [TOKEN],
    );
    await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '10', 'test')`, [
      TOKEN,
    ]);
    const added = await alice.client.post(`/api/tenants/${tenant}/wallets`, {
      family: 'eip155',
      address: `0x${'5'.repeat(40)}`,
      label: 'Home wallet',
      tags: [],
    });
    expect(added.status).toBe(201);
    const home = added.body as WalletSummary;
    const active = await confirmedWallet('Valued');
    const [linked] = (await readWallets([active.evmAddress])).map((w) => w.id);
    if (linked === undefined) throw new Error('no read wallet');
    await holds(home.id, 2n);
    await holds(linked, 1n);

    const homePage = await portfolio('');
    expect(homePage.totalUsd).toBe('20');
    expect(homePage.byWallet.map((w) => w.walletId)).toContain(home.id);
    expect(homePage.byWallet.map((w) => w.walletId)).not.toContain(linked);
    const agentsPage = await portfolio('?group=agents');
    expect(agentsPage.totalUsd).toBe('10');
    expect(agentsPage.byWallet.map((w) => w.walletId)).not.toContain(home.id);
    expect((await portfolio(`?walletId=${linked}`)).totalUsd).toBe('10');
    const agentPage = await portfolio(`?managedWalletId=${active.id}`);
    expect(agentPage.totalUsd).toBe('10');
    // Its EVM and Solana read wallets, nothing else.
    expect(agentPage.byWallet).toHaveLength(2);
    expect(agentPage.byWallet.map((w) => w.walletId)).toContain(linked);
    expect(agentPage.byWallet.map((w) => w.walletId)).not.toContain(home.id);
    expect((await portfolio(`?managedWalletId=${home.id}`)).totalUsd).toBe('0');
    // The other views take the same scopes.
    for (const path of [
      'portfolio/history',
      'earn',
      'positions',
      'activity',
      'analytics/composition',
      'analytics/fees',
      'analytics/pnl',
    ]) {
      expectOk(await alice.client.get(`/api/tenants/${tenant}/${path}?group=agents`));
      expectOk(await alice.client.get(`/api/tenants/${tenant}/${path}?managedWalletId=${active.id}`));
    }

    const listed = ((await alice.client.get(`/api/tenants/${tenant}/wallets`)).body as WalletListResponse).wallets;
    expect(listed.find((w) => w.id === linked)?.managedWalletId).toBe(active.id);
    expect(listed.find((w) => w.id === home.id)?.managedWalletId).toBeNull();
    const wallet = `/api/tenants/${tenant}/wallets/${linked}`;
    expect(errorCode(await alice.client.patch(wallet, { label: 'Renamed here' }))).toBe('WALLET_STATE');
    expect(errorCode(await alice.client.delete(wallet))).toBe('WALLET_STATE');
    expect(errorCode(await alice.client.get(`/api/tenants/${tenant}/portfolio?group=other`))).toBe('INVALID_INPUT');
  });

  it('lists the venue accounts of the wallets of Agents apart, and counts them in their chart (Agents 3-10f)', async () => {
    const active = await confirmedWallet('Perp');
    const owner = inject('ownerUrl');
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const reading = async (network: string, at: number, value: string): Promise<void> => {
      await queryAsOwner(
        owner,
        `INSERT INTO venue_account_values (tenant_id, managed_wallet_id, venue, network, at, value)
         VALUES ($1, $2, 'venue:hyperliquid', $3, $4, $5)`,
        [tenant, active.id, network, new Date(at).toISOString(), value],
      );
    };
    // Before the chart's day, inside it, and now; the testnet one is not this API's network.
    await reading('mainnet', hour - 30 * 3_600_000, '40');
    await reading('mainnet', hour - 5 * 3_600_000, '55.5');
    await reading('mainnet', hour, '61.25');
    await reading('testnet', hour, '1000');

    const own = await portfolio(`?managedWalletId=${active.id}`);
    expect(own.venues).toEqual([
      {
        managedWalletId: active.id,
        venue: 'venue:hyperliquid',
        valueUsd: '61.25',
        at: new Date(hour).toISOString(),
      },
    ]);
    expect(own.totalUsd).toBe('0');
    expect((await portfolio('?group=agents')).venues.map((v) => v.managedWalletId)).toContain(active.id);
    expect((await portfolio('')).venues).toEqual([]);

    const history = await alice.client.get(
      `/api/tenants/${tenant}/portfolio/history?managedWalletId=${active.id}&range=1d`,
    );
    expectOk(history);
    const points = (history.body as HistoryResponse).points;
    const valueAt = (ms: number): string | undefined => points.findLast((p) => Date.parse(p.ts) <= ms)?.totalUsd;
    expect(points.at(-1)?.totalUsd).toBe('61.25');
    expect(valueAt(hour - 5 * 3_600_000)).toBe('55.5');
    expect(valueAt(hour - 6 * 3_600_000)).toBe('40');
  });
});

describe('pausing (Agents 2-1)', () => {
  it('pauses a wallet without a passkey check, resumes it only after one', async () => {
    const active = await confirmedWallet('To pause');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const paused = await later.post(`${wallets()}/${active.id}/pause`);
    expectOk(paused);
    expect((paused.body as ManagedWalletView).pausedAt).not.toBeNull();
    expect(errorCode(await later.post(`${wallets()}/${active.id}/resume`))).toBe('REAUTH_REQUIRED');
    expectOk(await reauthenticate(later, alice.authenticator));
    expect(((await later.post(`${wallets()}/${active.id}/resume`)).body as ManagedWalletView).pausedAt).toBeNull();
    const actions = (await auditLog()).filter((e) => e.target === active.id).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['managed_wallet.paused', 'managed_wallet.resumed']));
  });

  it('pauses the whole workspace the same way', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const paused = await later.post(`${agents()}/pause`);
    expectOk(paused);
    expect((paused.body as AgentsStatusResponse).pausedAt).not.toBeNull();
    expect(errorCode(await later.post(`${agents()}/resume`))).toBe('REAUTH_REQUIRED');
    expectOk(await reauthenticate(later, alice.authenticator));
    expect(((await later.post(`${agents()}/resume`)).body as AgentsStatusResponse).pausedAt).toBeNull();
    expect(errorCode(await bob.post(`/api/tenants/${tenant}/agents/pause`))).toBe('NOT_FOUND');
  });

  it('tells the members on Telegram, once per change', async () => {
    const aliceId = alice.me.user.id;
    const chatId = '5550001';
    await withUser(t.database.db, aliceId, (tx) =>
      createTelegramLinkCode(tx, aliceId, 'alice-agents-link-code', new Date(Date.now() + 60_000)),
    );
    expect(await linkTelegramChat(t.database.db, 'alice-agents-link-code', chatId, undefined)).toBe(aliceId);
    const active = await confirmedWallet('Told');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expectOk(await later.post(`${wallets()}/${active.id}/pause`));
    expectOk(await later.post(`${agents()}/pause`));
    expectOk(await later.post(`${agents()}/pause`));

    const told = (await dueAlerts(t.database.db, 100)).filter((a) => a.chatId === chatId);
    expect(told.map((a) => a.data)).toEqual([
      { paused: true, workspace: 'Alice agents workspace', wallet: 'Told', channel: 'app' },
      { paused: true, workspace: 'Alice agents workspace', wallet: null, channel: 'app' },
    ]);
    expectOk(await reauthenticate(later, alice.authenticator));
    expectOk(await later.post(`${agents()}/resume`));
    expectOk(await later.post(`${wallets()}/${active.id}/resume`));
    await later.delete('/api/security/telegram');
  });
});

describe('the address book of withdrawals (Agents 2-1)', () => {
  const book = (): string => `${agents()}/addresses`;
  const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';

  async function entries(): Promise<WithdrawalAddressView[]> {
    const response = await alice.client.get(book());
    expectOk(response);
    return (response.body as WithdrawalAddressesResponse).addresses;
  }

  it('takes in a read-only wallet added to the workspace, usable 24 hours later', async () => {
    const added = await alice.client.post(`/api/tenants/${tenant}/wallets`, {
      family: 'eip155',
      address: '0x8617E340B3D01FA5F11F306F4090FD50E238070D',
      label: 'Cold storage',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const entry = (await entries()).find((e) => e.address === '0x8617e340b3d01fa5f11f306f4090fd50e238070d');
    expect(entry).toMatchObject({ family: 'eip155', label: 'Cold storage', active: false });
    expect(entry?.walletId).not.toBeNull();
  });

  it('adds an address after a fresh passkey check, lowercase for EVM, once', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const body = { family: 'eip155', address: EVM_ADDRESS, label: 'Ledger' };
    expect(errorCode(await later.post(book(), body))).toBe('REAUTH_REQUIRED');
    const added = await alice.client.post(book(), body);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const entry = added.body as WithdrawalAddressView;
    expect(entry).toMatchObject({ address: EVM_ADDRESS.toLowerCase(), label: 'Ledger', walletId: null, active: false });
    expect(Date.parse(entry.activeFrom)).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(errorCode(await alice.client.post(book(), body))).toBe('WALLET_EXISTS');
    expect(errorCode(await alice.client.post(book(), { ...body, address: 'not an address' }))).toBe('INVALID_WALLET');
    expect(errorCode(await alice.client.post(book(), { ...body, family: 'solana' }))).toBe('INVALID_WALLET');
    expect(errorCode(await bob.get(`/api/tenants/${tenant}/agents/addresses`))).toBe('NOT_FOUND');
  });

  it('removes an address without a passkey check, and records both changes', async () => {
    const id = (await entries()).find((e) => e.address === EVM_ADDRESS.toLowerCase())?.id ?? '';
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expectOk(await later.delete(`${book()}/${id}`));
    expect(errorCode(await later.delete(`${book()}/${id}`))).toBe('NOT_FOUND');
    expect((await entries()).map((e) => e.address)).not.toContain(EVM_ADDRESS.toLowerCase());
    const actions = (await auditLog()).filter((e) => e.target === id).map((e) => e.action);
    expect(actions).toEqual(['withdrawal_address.added', 'withdrawal_address.removed']);
  });
});

describe('a signer that cannot be reached', () => {
  it('shows as unavailable and refuses new wallets', async () => {
    signer.reachable = false;
    try {
      expect(((await alice.client.get(agents())).body as AgentsStatusResponse).signer).toBe('unavailable');
      expect(((await alice.client.get('/api/operator/signer')).body as OperatorSignerResponse).state).toBe(
        'unavailable',
      );
      expect(errorCode(await alice.client.post(wallets(), { name: 'x', goal: 'other' }))).toBe('SIGNER_UNAVAILABLE');
      // The list never needs the signer.
      expectOk(await alice.client.get(wallets()));
    } finally {
      signer.reachable = true;
    }
  });
});
