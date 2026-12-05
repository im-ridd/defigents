import { randomUUID } from 'node:crypto';
import type {
  DiscoverResponse,
  FollowedListResponse,
  FollowedWalletView,
  MovesResponse,
  TraderResponse,
} from '@defigents/api-contract';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import type { TraderAccountResult } from '@defigents/jobs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { WalletLookups } from '../src/portfolio/wallet-lookups.ts';
import { errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

const BASE = 'eip155:8453';
const ETH_ON_BASE = `${BASE}/slip44:60`;
const BTC = 'venue:hyperliquid/perp:BTC';

let t: TestApp;
let owner: DatabaseHandle;
let alice: Account;
let tenant: string;
let kickoffs = 0;
const live = new Map<string, TraderAccountResult>();

function randomAddress(): string {
  return `0x${randomUUID().replaceAll('-', '')}${'0'.repeat(8)}`;
}

const base = (): string => `/api/tenants/${tenant}/smart-money`;

async function follow(address: string, label = 'Whale'): Promise<FollowedWalletView> {
  const response = await alice.client.post(`${base()}/followed`, { address, label });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as FollowedWalletView;
}

/** What the worker would have read about a followed address (global tables, owner connection). */
async function seedTracked(address: string): Promise<void> {
  const db = owner.db;
  await db
    .update(schema.trackedAddresses)
    .set({
      perpAccountValue: '250000.5',
      positionsAt: new Date(),
      perpPnlWeek: '1200',
      perpPnlMonth: '-300',
      perpCurves: { week: [[1000, '249000', '0']], month: [] },
      evmChains: [BASE],
      chainsCheckedAt: new Date(),
      balancesAt: new Date(),
    })
    .where(eq(schema.trackedAddresses.address, address));
  await db
    .insert(schema.assets)
    .values({ id: ETH_ON_BASE, chainId: BASE, symbol: 'ETH', decimals: 18, source: 'test' })
    .onConflictDoNothing();
  await db
    .insert(schema.trackedPerpPositions)
    .values([
      { address, asset: BTC, side: 'long', size: '1.5', value: '135000', unrealizedPnl: '2500', leverage: '3' },
    ]);
  await db
    .insert(schema.trackedBalances)
    .values([{ address, chainId: BASE, asset: ETH_ON_BASE, quantity: '2', priceUsd: '3000', valueUsd: '6000' }]);
  const ts = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
  await db.insert(schema.trackedEvents).values([
    {
      ts: ts(1),
      address,
      source: 'venue:hyperliquid',
      ref: '1',
      kind: 'open',
      asset: BTC,
      side: 'long',
      quantity: '1.5',
      price: '90000',
      valueUsd: '135000',
    },
    {
      ts: ts(2),
      address,
      source: BASE,
      ref: `0xabc:${ETH_ON_BASE}`,
      kind: 'receive',
      asset: ETH_ON_BASE,
      quantity: '0.1',
      price: '3000',
      valueUsd: '300',
      hash: '0xabc',
      approximate: true,
    },
    {
      ts: ts(3),
      address,
      source: 'venue:hyperliquid',
      ref: '2',
      kind: 'close',
      asset: BTC,
      side: 'short',
      quantity: '0.01',
      price: '91000',
      valueUsd: '910',
      realizedPnl: '-5',
    },
  ]);
}

function candidate(address: string, values: Partial<typeof schema.traderCandidates.$inferInsert>) {
  return {
    address,
    displayName: null,
    accountValue: '500000',
    pnlDay: '0',
    roiDay: '0',
    pnlWeek: '0',
    roiWeek: '0',
    pnlMonth: '0',
    roiMonth: '0',
    volumeMonth: '1000000',
    pnlAllTime: '0',
    roiAllTime: '0',
    volumeAllTime: '1000000',
    ...values,
  };
}

const ANALYSIS = {
  analyzedAt: new Date(),
  fortnights: 6,
  direction: 'long',
  openPositions: 1,
  fillsPerDay: '2',
  maxDrawdown: '0.1',
};

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  const lookups: WalletLookups = {
    resolveName: () => Promise.resolve(undefined),
    accountsExist: () => Promise.resolve(undefined),
    traderAccount: (address) => Promise.resolve(live.get(address)),
  };
  t = await startApp(
    {},
    {
      walletLookups: lookups,
      followKickoff: () => {
        kickoffs += 1;
        return Promise.resolve();
      },
    },
  );
  alice = await setupAccount(t.app, 'Alice smart money');
  tenant = alice.me.tenants[0]?.id ?? '';
});

afterAll(async () => {
  await t.close();
  await owner.close();
});

describe('followed wallets (ADR 0032)', () => {
  it('follows an address once, asks the worker to read it now, and audits it', async () => {
    const address = randomAddress();
    const before = kickoffs;
    const view = await follow(address.toUpperCase().replace('0X', '0x'), 'Big whale');
    expect(view).toMatchObject({ address, label: 'Big whale', note: null, perp: null, evm: { chains: null } });
    expect(kickoffs).toBe(before + 1);
    const again = await alice.client.post(`${base()}/followed`, { address, label: 'Again' });
    expect(errorCode(again)).toBe('ALREADY_FOLLOWED');
    expect(again.status).toBe(409);
    expect(errorCode(await alice.client.post(`${base()}/followed`, { address: '0x12', label: 'x' }))).toBe(
      'INVALID_INPUT',
    );
    const audit = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.select({ action: schema.auditLog.action }).from(schema.auditLog),
    );
    expect(audit.map((a) => a.action)).toContain('smart-money.followed');
  });

  it('renames, clears the note and stops following', async () => {
    const view = await follow(randomAddress());
    const renamed = await alice.client.patch(`${base()}/followed/${view.id}`, { label: 'Renamed', note: 'watch BTC' });
    expect(renamed.body).toMatchObject({ label: 'Renamed', note: 'watch BTC' });
    const cleared = await alice.client.patch(`${base()}/followed/${view.id}`, { note: '' });
    expect(cleared.body).toMatchObject({ label: 'Renamed', note: null });
    expect((await alice.client.delete(`${base()}/followed/${view.id}`)).status).toBe(200);
    expect(errorCode(await alice.client.delete(`${base()}/followed/${view.id}`))).toBe('NOT_FOUND');
  });

  it('shows what the worker read: account, positions, tokens and moves, newest first', async () => {
    const address = randomAddress();
    const view = await follow(address, 'Seeded');
    await seedTracked(address);
    const list = (await alice.client.get(`${base()}/followed`)).body as FollowedListResponse;
    expect(list.limit).toBe(30);
    expect(list.wallets.find((w) => w.id === view.id)).toMatchObject({
      perp: {
        accountValue: '250000.5',
        pnlWeek: '1200',
        positions: [{ coin: 'BTC', side: 'long', valueUsd: '135000', leverage: '3' }],
      },
      evm: { chains: [{ id: BASE, name: 'Base' }], valueUsd: '6000' },
      error: null,
    });

    const feed = (await alice.client.get(`${base()}/moves?followedId=${view.id}`)).body as MovesResponse;
    expect(feed.moves.map((m) => [m.kind, m.symbol, m.sourceName, m.label])).toEqual([
      ['open', 'BTC', 'Hyperliquid', 'Seeded'],
      ['receive', 'ETH', 'Base', 'Seeded'],
      ['close', 'BTC', 'Hyperliquid', 'Seeded'],
    ]);
    const evm = (await alice.client.get(`${base()}/moves?followedId=${view.id}&source=evm`)).body as MovesResponse;
    expect(evm.moves.map((m) => [m.quantity, m.approximate])).toEqual([['0.1', true]]);
    const big = (await alice.client.get(`${base()}/moves?followedId=${view.id}&minValue=500&kind=close`))
      .body as MovesResponse;
    expect(big.moves.map((m) => m.realizedPnl)).toEqual(['-5']);

    const first = (await alice.client.get(`${base()}/moves?followedId=${view.id}&limit=2`)).body as MovesResponse;
    expect(first.moves).toHaveLength(2);
    expect(first.nextBefore).not.toBeNull();
    const next = (
      await alice.client.get(
        `${base()}/moves?followedId=${view.id}&limit=2&before=${encodeURIComponent(first.nextBefore ?? '')}`,
      )
    ).body as MovesResponse;
    expect(next.moves.map((m) => m.kind)).toEqual(['close']);
    expect(next.nextBefore).toBeNull();

    const page = (await alice.client.get(`${base()}/traders/${address}`)).body as TraderResponse;
    expect(page).toMatchObject({
      followed: { id: view.id, label: 'Seeded' },
      perp: { accountValue: '250000.5', live: false, curves: { week: [[1000, '249000', '0']], day: [], allTime: [] } },
      evm: { valueUsd: '6000', balances: [{ chainName: 'Base', quantity: '2', valueUsd: '6000' }] },
    });
  });

  it('keeps a workspace within 30 followed wallets', async () => {
    const bob = await setupAccount(t.app, 'Bob smart money');
    const bobBase = `/api/tenants/${bob.me.tenants[0]?.id ?? ''}/smart-money/followed`;
    for (let i = 0; i < 30; i++) {
      const response = await bob.client.post(bobBase, { address: randomAddress(), label: `Trader ${String(i)}` });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    const over = await bob.client.post(bobBase, { address: randomAddress(), label: 'One too many' });
    expect(errorCode(over)).toBe('FOLLOW_LIMIT');
    // Someone else's workspace is not found.
    expect(errorCode(await bob.client.get(`${base()}/followed`))).toBe('NOT_FOUND');
  });
});

describe('discover (ADR 0032)', () => {
  const steady = randomAddress();
  const bot = randomAddress();
  const hot = randomAddress();
  const labelled = randomAddress();

  beforeAll(async () => {
    await owner.db.insert(schema.traderCandidates).values([
      candidate(steady, {
        ...ANALYSIS,
        positiveFortnights: 6,
        style: 'swing',
        displayName: 'Calm',
        pnlMonth: '1000',
      }),
      candidate(bot, { ...ANALYSIS, positiveFortnights: 6, style: 'bot', maxDrawdown: '0.01', pnlMonth: '2000' }),
      candidate(hot, { pnlMonth: '99999999', accountValue: '2000000' }),
    ]);
    await owner.db.insert(schema.smartMoneyLists).values([
      {
        source: 'nansen',
        scope: 'hyperliquid',
        address: labelled,
        label: 'Smart HL Perps Trader',
        pnlUsd: '5',
        rank: 0,
      },
    ]);
  });

  it('ranks the steady ones without bots, unless asked for every style', async () => {
    const lens = (await alice.client.get(`${base()}/discover`)).body as DiscoverResponse;
    const addresses = lens.traders.map((x) => x.address);
    expect(addresses).toContain(steady);
    expect(addresses).not.toContain(bot);
    expect(addresses).not.toContain(hot);
    expect(lens.traders.find((x) => x.address === steady)).toMatchObject({
      displayName: 'Calm',
      analysis: { positiveFortnights: 6, style: 'swing', direction: 'long' },
      followedId: null,
    });
    expect(lens.smartMoneyLists).toBe(true);
    const all = (await alice.client.get(`${base()}/discover?showAll=true`)).body as DiscoverResponse;
    expect(all.traders.map((x) => x.address)).toContain(bot);
  });

  it('puts the best month first, with filters on size', async () => {
    const month = (await alice.client.get(`${base()}/discover?lens=month`)).body as DiscoverResponse;
    expect(month.traders[0]?.address).toBe(hot);
    const small = (await alice.client.get(`${base()}/discover?lens=month&size=small`)).body as DiscoverResponse;
    expect(small.traders.map((x) => x.address)).not.toContain(hot);
  });

  it("shows Nansen's list and which traders the workspace follows", async () => {
    const view = await follow(labelled, 'From Nansen');
    const nansen = (await alice.client.get(`${base()}/discover?lens=nansen`)).body as DiscoverResponse;
    expect(nansen.traders.find((x) => x.address === labelled)).toMatchObject({
      smartMoney: { source: 'nansen', label: 'Smart HL Perps Trader', pnlUsd: '5' },
      followedId: view.id,
      leaderboard: null,
    });
  });

  it('reads the account of a trader not followed now, through the worker', async () => {
    live.set(steady, {
      accountValue: '1000',
      positions: [
        {
          asset: BTC,
          side: 'short',
          size: '1',
          entryPrice: null,
          value: '10',
          unrealizedPnl: '0',
          leverage: null,
          liquidationPrice: null,
        },
      ],
      curves: { day: [], week: [], month: [], allTime: [[1, '1000', '0']] },
    });
    const page = (await alice.client.get(`${base()}/traders/${steady}`)).body as TraderResponse;
    expect(page).toMatchObject({
      followed: null,
      analysis: { style: 'swing' },
      perp: { accountValue: '1000', live: true, positions: [{ coin: 'BTC', side: 'short' }] },
      evm: null,
    });
    const unknown = (await alice.client.get(`${base()}/traders/${randomAddress()}`)).body as TraderResponse;
    expect(unknown).toMatchObject({ followed: null, leaderboard: null, perp: null });
  });
});
