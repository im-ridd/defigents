import type { ExchangeAccountsResponse, ExchangeAccountView } from '@defigents/api-contract';
import { schema, withTenant } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { credentialsPlace, generateSealKeys, open } from '@defigents/secrets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const keys = generateSealKeys();
const API_KEY = 'test-api-key-0000-1234';
const SECRET = 'test-secret-do-not-log-5678';

let t: TestApp;
let alice: Account;
let tenant: string;
const base = (): string => `/api/tenants/${tenant}/exchange-accounts`;

const checks: { tenantId: string; accountId: string }[] = [];

beforeAll(async () => {
  const trigger = {
    request: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    checkExchange: (ref: { tenantId: string; accountId: string }) => {
      checks.push(ref);
      return Promise.resolve();
    },
  };
  t = await startApp({ exchangeSealKey: keys.publicKey }, { snapshotTrigger: trigger });
  alice = await setupAccount(t.app, 'Alice exchanges');
  tenant = alice.me.tenants[0]?.id ?? '';
});

afterAll(async () => {
  await t.close();
});

describe('exchange accounts (ADR 0027)', () => {
  it('lists none at first and tells the feature is on', async () => {
    const response = await alice.client.get(base());
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ accounts: [], enabled: true });
  });

  it('stores the credentials sealed for the worker, never returns or logs them', async () => {
    const added = await alice.client.post(base(), {
      exchange: 'htx',
      label: 'Main HTX',
      apiKey: API_KEY,
      secret: SECRET,
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const account = added.body as ExchangeAccountView;
    expect(account).toMatchObject({ exchange: 'htx', label: 'Main HTX', keyHint: '1234', status: 'pending' });
    // The worker is asked to check the key right away.
    expect(checks).toContainEqual({ tenantId: tenant, accountId: account.id });
    const listed = (await alice.client.get(base())).body as ExchangeAccountsResponse;
    expect(JSON.stringify(listed)).not.toContain(SECRET);
    expect(JSON.stringify(listed)).not.toContain(API_KEY);

    const [row] = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.select().from(schema.exchangeAccounts),
    );
    expect(row?.credentials).not.toContain(SECRET);
    const opened = JSON.parse(open(keys.privateKey, row?.credentials ?? '', credentialsPlace(tenant, account.id))) as {
      apiKey: string;
      secret: string;
    };
    expect(opened).toEqual({ apiKey: API_KEY, secret: SECRET });

    const audit = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.select({ action: schema.auditLog.action, data: schema.auditLog.data }).from(schema.auditLog),
    );
    expect(JSON.stringify(audit)).not.toContain(SECRET);
    expect(audit.map((a) => a.action)).toContain('exchange.account.added');
  });

  it('refuses malformed keys and unknown exchanges', async () => {
    const add = (body: object) => alice.client.post(base(), body);
    expect(errorCode(await add({ exchange: 'ftx', label: 'x', apiKey: API_KEY, secret: SECRET }))).toBe(
      'INVALID_INPUT',
    );
    expect(errorCode(await add({ exchange: 'okx', label: 'x', apiKey: 'short', secret: SECRET }))).toBe(
      'INVALID_INPUT',
    );
    expect(errorCode(await add({ exchange: 'okx', label: 'x', apiKey: API_KEY, secret: SECRET }))).toBe(
      'INVALID_EXCHANGE_ACCOUNT',
    );
    expect(errorCode(await add({ exchange: 'okx', label: 'x', apiKey: 'with space key', secret: SECRET }))).toBe(
      'INVALID_INPUT',
    );
  });

  it('lets owners remove an account; other workspaces see nothing', async () => {
    const bob = await setupAccount(t.app, 'Bob exchanges');
    expect(errorCode(await bob.client.get(base()))).toBe('NOT_FOUND');
    const [account] = ((await alice.client.get(base())).body as ExchangeAccountsResponse).accounts;
    if (!account) throw new Error('account missing');
    expect(errorCode(await bob.client.delete(`${base()}/${account.id}`))).toBe('NOT_FOUND');
    expect((await alice.client.delete(`${base()}/${account.id}`)).status).toBe(200);
    expect(((await alice.client.get(base())).body as ExchangeAccountsResponse).accounts).toEqual([]);
    expect(errorCode(await alice.client.delete(`${base()}/${account.id}`))).toBe('NOT_FOUND');
  });

  it("removes the account's wallet with it, and the account with its wallet", async () => {
    const add = async (label: string): Promise<ExchangeAccountView> =>
      (await alice.client.post(base(), { exchange: 'htx', label, apiKey: API_KEY, secret: SECRET }))
        .body as ExchangeAccountView;
    // As the worker does once the key is accepted.
    const link = (accountId: string) =>
      withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
        const [wallet] = await tx
          .insert(schema.wallets)
          .values({ tenantId: tenant, namespace: 'cex', address: `htx-${accountId.replaceAll('-', '')}`, label: 'x' })
          .returning({ id: schema.wallets.id });
        await tx
          .update(schema.exchangeAccounts)
          .set({ walletId: wallet?.id ?? null })
          .where(eq(schema.exchangeAccounts.id, accountId));
        return wallet?.id ?? '';
      });
    const wallets = async () =>
      withTenant(t.database.db, { tenantId: tenant }, (tx) =>
        tx.select({ id: schema.wallets.id }).from(schema.wallets),
      );

    const first = await add('First');
    const firstWallet = await link(first.id);
    expect((await alice.client.delete(`${base()}/${first.id}`)).status).toBe(200);
    expect((await wallets()).map((w) => w.id)).not.toContain(firstWallet);

    const second = await add('Second');
    const secondWallet = await link(second.id);
    const removed = await alice.client.delete(`/api/tenants/${tenant}/wallets/${secondWallet}`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(((await alice.client.get(base())).body as ExchangeAccountsResponse).accounts).toEqual([]);
  });

  it('is off without the worker key', async () => {
    const off = await startApp();
    try {
      const carol = await setupAccount(off.app, 'Carol exchanges');
      const url = `/api/tenants/${carol.me.tenants[0]?.id ?? ''}/exchange-accounts`;
      expect(((await carol.client.get(url)).body as ExchangeAccountsResponse).enabled).toBe(false);
      const refused = await carol.client.post(url, { exchange: 'htx', label: 'x', apiKey: API_KEY, secret: SECRET });
      expect(errorCode(refused)).toBe('EXCHANGES_DISABLED');
    } finally {
      await off.close();
    }
  });
});
