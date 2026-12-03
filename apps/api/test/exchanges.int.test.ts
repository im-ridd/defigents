import type { ExchangeAccountsResponse, ExchangeAccountView } from '@defigents/api-contract';
import { schema, withTenant } from '@defigents/db';
import { generateSealKeys, open } from '@defigents/secrets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credentialsPlace } from '../src/exchanges/exchange-accounts.ts';
import { errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const keys = generateSealKeys();
const API_KEY = 'test-api-key-0000-1234';
const SECRET = 'test-secret-do-not-log-5678';

let t: TestApp;
let alice: Account;
let tenant: string;
const base = (): string => `/api/tenants/${tenant}/exchange-accounts`;

beforeAll(async () => {
  t = await startApp({ exchangeSealKey: keys.publicKey });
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
