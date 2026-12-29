import type { HistoryResponse, ManualEntriesResponse, PortfolioResponse } from '@defigents/api-contract';
import { queryAsOwner } from '@defigents/db/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const XMR = 'monero:418015bb9ae982a1975da7d79277c270/slip44:128';
const DAY = 86_400_000;

let t: TestApp;
let alice: Account;
let tenant: string;
const base = (): string => `/api/tenants/${tenant}`;
const day = (daysAgo: number): string => new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);

async function entries(): Promise<ManualEntriesResponse> {
  const response = await alice.client.get(`${base()}/manual-entries`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as ManualEntriesResponse;
}

beforeAll(async () => {
  t = await startApp();
  alice = await setupAccount(t.app, 'Alice manual');
  tenant = alice.me.tenants[0]?.id ?? '';
  // Monero at 300 USD for the last 40 days (the migration has the coin; prices are the worker's job).
  await queryAsOwner(
    inject('ownerUrl'),
    `INSERT INTO prices (asset_id, ts, usd, source)
     SELECT $1, date_trunc('day', now()) - make_interval(days => i), 300, 'test' FROM generate_series(0, 40) AS i
     ON CONFLICT DO NOTHING`,
    [XMR],
  );
});

afterAll(async () => {
  await t.close();
});

describe('manual entries (ADR 0022)', () => {
  it('lists the coins that can be entered, and no entries at first', async () => {
    const empty = await entries();
    expect(empty.coins.map((c) => c.symbol)).toEqual(['XMR']);
    expect(empty).toMatchObject({ entries: [], walletId: null });
  });

  it('refuses a coin that cannot be entered, a future date, zero and too many decimals', async () => {
    const add = (body: object) => alice.client.post(`${base()}/manual-entries`, body);
    expect(errorCode(await add({ assetId: 'eip155:1/slip44:60', amount: '1', acquiredAt: day(1) }))).toBe(
      'INVALID_ENTRY',
    );
    expect(errorCode(await add({ assetId: XMR, amount: '1', acquiredAt: day(-2) }))).toBe('INVALID_ENTRY');
    expect(errorCode(await add({ assetId: XMR, amount: '0', acquiredAt: day(1) }))).toBe('INVALID_ENTRY');
    expect(errorCode(await add({ assetId: XMR, amount: '1.0000000000001', acquiredAt: day(1) }))).toBe('INVALID_ENTRY');
  });

  it('counts an entry in the totals now and in the value over time from the day it was acquired', async () => {
    const added = await alice.client.post(`${base()}/manual-entries`, {
      assetId: XMR,
      amount: '2.5',
      acquiredAt: day(10),
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    const listed = await entries();
    expect(listed.entries).toMatchObject([{ symbol: 'XMR', amount: '2.5', valueUsd: '750' }]);
    expect(listed.walletId).not.toBeNull();

    const portfolio = (await alice.client.get(`${base()}/portfolio`)).body as PortfolioResponse;
    expect(portfolio.totalUsd).toBe('750');
    // Nothing is read for it: it has no date and is never late.
    expect(portfolio).toMatchObject({ asOf: null, late: [] });
    expect(portfolio.byWallet.map((w) => [w.label, w.valueUsd])).toEqual([['Manual entries', '750']]);

    const history = (await alice.client.get(`${base()}/portfolio/history?range=30d`)).body as HistoryResponse;
    const values = history.points.map((p) => p.totalUsd);
    expect(values.at(-1)).toBe('750');
    // Before the day of the entry the wallet held nothing.
    expect(values.filter((v) => v === '0').length).toBeGreaterThan(20);
    const wallets = await alice.client.get(`${base()}/wallets`);
    expect(JSON.stringify(wallets.body)).toContain('"family":"manual"');
  });

  it('lets owners remove an entry; other workspaces see nothing', async () => {
    const bob = await setupAccount(t.app, 'Bob manual');
    expect(errorCode(await bob.client.get(`${base()}/manual-entries`))).toBe('NOT_FOUND');
    const [entry] = (await entries()).entries;
    if (!entry) throw new Error('entry missing');
    expect(errorCode(await bob.client.delete(`${base()}/manual-entries/${entry.id}`))).toBe('NOT_FOUND');
    expect((await alice.client.delete(`${base()}/manual-entries/${entry.id}`)).status).toBe(200);
    expect((await entries()).entries).toEqual([]);
    const portfolio = (await alice.client.get(`${base()}/portfolio`)).body as PortfolioResponse;
    expect(portfolio.totalUsd).toBe('0');
    expect(errorCode(await alice.client.delete(`${base()}/manual-entries/${entry.id}`))).toBe('NOT_FOUND');
  });
});
