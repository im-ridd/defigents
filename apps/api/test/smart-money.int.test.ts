import { randomUUID } from 'node:crypto';
import type {
  MarketResponse,
  DiscoverResponse,
  FollowedListResponse,
  FollowedWalletView,
  MovesResponse,
  PositioningCoinResponse,
  PositioningResponse,
  StoriesResponse,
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
const ETH_PERP = 'venue:hyperliquid/perp:ETH';
const HOUR = 3_600_000;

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

  it('tells a failure on a chain still read, not one left from a chain no longer read', async () => {
    const address = randomAddress();
    const view = await follow(address, 'Failing');
    await seedTracked(address);
    const fail = (chain: string, error: string) =>
      owner.db
        .insert(schema.trackedSync)
        .values({ address, chainId: chain, lastError: error })
        .onConflictDoUpdate({
          target: [schema.trackedSync.address, schema.trackedSync.chainId],
          set: { lastError: error },
        });
    const shown = async (): Promise<string | null | undefined> => {
      const list = (await alice.client.get(`${base()}/followed`)).body as FollowedListResponse;
      return list.wallets.find((w) => w.id === view.id)?.error;
    };
    await fail('eip155:146', 'not enabled');
    expect(await shown()).toBeNull();
    await fail(BASE, 'rpc down');
    expect(await shown()).toBe('rpc down');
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
  const labelledHot = randomAddress();
  const evmWallet = randomAddress();
  const [bigVault, smallVault] = [randomAddress(), randomAddress()];
  const vault = (name: string, tvl: string) => ({
    vaultName: name,
    vaultLeader: randomAddress(),
    vaultTvl: tvl,
    vaultApr: '0.31',
  });

  beforeAll(async () => {
    await owner.db.insert(schema.traderCandidates).values([
      candidate(smallVault, { ...ANALYSIS, positiveFortnights: 4, ...vault('Small vault', '150000') }),
      candidate(bigVault, {
        ...ANALYSIS,
        positiveFortnights: 5,
        style: 'market-maker',
        ...vault('Big vault', '9000000'),
      }),
      candidate(steady, {
        ...ANALYSIS,
        positiveFortnights: 6,
        style: 'swing',
        displayName: 'Calm',
        pnlMonth: '1000',
      }),
      candidate(bot, { ...ANALYSIS, positiveFortnights: 6, style: 'bot', maxDrawdown: '0.01', pnlMonth: '2000' }),
      candidate(hot, { pnlMonth: '99999999', accountValue: '2000000' }),
      candidate(labelled, { ...ANALYSIS, positiveFortnights: 5, pnlMonth: '400' }),
      candidate(labelledHot, { pnlMonth: '500' }),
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
      {
        source: 'nansen',
        scope: 'hyperliquid',
        address: labelledHot,
        label: 'Smart HL Perps Trader',
        pnlUsd: '7',
        rank: 1,
      },
      // EVM wallets are not Hyperliquid traders: never in the list.
      { source: 'nansen', scope: 'evm', address: evmWallet, label: 'Smart Trader', pnlUsd: '9', rank: 0 },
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
    const month = (await alice.client.get(`${base()}/discover?sort=month`)).body as DiscoverResponse;
    expect(month.sort).toBe('month');
    expect(month.traders[0]?.address).toBe(hot);
    const small = (await alice.client.get(`${base()}/discover?sort=month&size=small`)).body as DiscoverResponse;
    expect(small.traders.map((x) => x.address)).not.toContain(hot);
  });

  it('keeps the vaults in the list whatever their style, and lists them alone on request', async () => {
    const list = (await alice.client.get(`${base()}/discover`)).body as DiscoverResponse;
    const addresses = list.traders.map((x) => x.address);
    expect(addresses).toEqual(expect.arrayContaining([bigVault, smallVault, steady]));
    expect(list.traders.find((x) => x.address === bigVault)).toMatchObject({
      vault: { name: 'Big vault', tvl: '9000000', apr: '0.31' },
    });
    expect(list.traders.find((x) => x.address === steady)?.vault).toBeNull();
    const vaults = (await alice.client.get(`${base()}/discover?vaults=true`)).body as DiscoverResponse;
    expect(new Set(vaults.traders.map((x) => x.address))).toEqual(new Set([bigVault, smallVault]));
  });

  it("marks Nansen's traders in the list, lists them alone on request, and shows who is followed", async () => {
    const view = await follow(labelled, 'From Nansen');
    const nansen = (await alice.client.get(`${base()}/discover?nansen=true&sort=month`)).body as DiscoverResponse;
    expect(new Set(nansen.traders.map((x) => x.address))).toEqual(new Set([labelled, labelledHot]));
    expect(nansen.traders.find((x) => x.address === labelled)).toMatchObject({
      smartMoney: { source: 'nansen', label: 'Smart HL Perps Trader', pnlUsd: '5' },
      followedId: view.id,
    });
    // Only analysed traders are ranked steady.
    const steadyNansen = (await alice.client.get(`${base()}/discover?nansen=true`)).body as DiscoverResponse;
    expect(steadyNansen.traders.map((x) => x.address)).toEqual([labelled]);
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

describe('stories (ADR 0033)', () => {
  const address = randomAddress();
  let followedId = '';
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
  const perpMove = { address, source: 'venue:hyperliquid', realizedPnl: '0' };

  beforeAll(async () => {
    followedId = (await follow(address, 'Storyteller')).id;
    await owner.db
      .update(schema.trackedAddresses)
      .set({ perpAccountValue: '200000', positionsAt: new Date() })
      .where(eq(schema.trackedAddresses.address, address));
    await owner.db.insert(schema.trackedPerpPositions).values([
      { address, asset: ETH_PERP, side: 'short', size: '15', value: '48000', unrealizedPnl: '-1500', leverage: '5' },
      { address, asset: BTC, side: 'long', size: '1.4', value: '126000', unrealizedPnl: '0', leverage: '2' },
    ]);
    await owner.db.insert(schema.trackedEvents).values([
      // Five days ago: the BTC long opens (the second page).
      {
        ...perpMove,
        ts: ago(120),
        ref: 's1',
        kind: 'open',
        asset: BTC,
        side: 'long',
        quantity: '1.5',
        price: '90000',
        valueUsd: '135000',
        positionAfter: '1.5',
      },
      // Two orders an hour apart: one ETH short, 46,500 $ of a 200,000 $ account.
      {
        ...perpMove,
        ts: ago(2),
        ref: 's2',
        kind: 'open',
        asset: ETH_PERP,
        side: 'short',
        quantity: '10',
        price: '3000',
        valueUsd: '30000',
        positionAfter: '-10',
      },
      {
        ...perpMove,
        ts: ago(1),
        ref: 's3',
        kind: 'increase',
        asset: ETH_PERP,
        side: 'short',
        quantity: '5',
        price: '3300',
        valueUsd: '16500',
        positionAfter: '-15',
      },
      // A small trim of the BTC long: under a quarter of the position.
      {
        ...perpMove,
        ts: ago(0.5),
        ref: 's4',
        kind: 'reduce',
        asset: BTC,
        side: 'long',
        quantity: '0.1',
        price: '90000',
        valueUsd: '9000',
        positionAfter: '1.4',
        realizedPnl: '50',
      },
      // A small swap on Base: two legs, one story.
      ...[
        { asset: ETH_ON_BASE, quantity: '-0.1', valueUsd: '300' },
        { asset: `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`, quantity: '299', valueUsd: '299' },
      ].map((leg, i) => ({
        ...leg,
        ts: ago(3),
        address,
        source: BASE,
        ref: `0xswap:${String(i)}`,
        kind: 'swap',
        hash: '0xswap',
      })),
    ]);
  });

  const stories = async (query: string): Promise<StoriesResponse> => {
    const response = await alice.client.get(`${base()}/stories?followedId=${followedId}${query}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body as StoriesResponse;
  };

  it('tells the orders as stories and keeps the ones that matter for the trader', async () => {
    const page = await stories('');
    expect(page.stories).toHaveLength(1);
    expect(page.stories[0]).toMatchObject({
      label: 'Storyteller',
      kind: 'opened',
      sourceName: 'Hyperliquid',
      valueUsd: '46500',
      accountShare: '0.2325',
      notable: true,
      perp: {
        symbol: 'ETH',
        side: 'short',
        orders: 2,
        positionBefore: '0',
        positionAfter: '-15',
        averagePrice: '3100',
        leverage: '5',
        // Mark 3,200: the price went up 3.2% against the short.
        now: { markPrice: '3200', move: '-0.032258', unrealizedPnl: '-1500' },
      },
    });
    expect(page.summary).toMatchObject({ traders: 1, opened: 1, closed: 0 });
    expect(page.summary?.flows.map((f) => [f.symbol, f.netUsd, f.buyers, f.sellers])).toEqual([
      ['ETH', '-46500', 0, 1],
      ['BTC', '-9000', 0, 1],
    ]);
  });

  it('shows every story on request, by source, and pages back by days', async () => {
    const all = await stories('&notable=false');
    expect(all.stories.map((s) => [s.kind, s.perp?.symbol ?? s.legs.length])).toEqual([
      ['reduced', 'BTC'],
      ['opened', 'ETH'],
      ['swapped', 2],
    ]);
    expect(all.stories[0]?.perp).toMatchObject({ change: '-0.066666', realizedPnl: '50', now: { move: '0' } });
    const evm = await stories('&notable=false&source=evm');
    expect(evm.stories.map((s) => [s.kind, s.sourceName, s.hash])).toEqual([['swapped', 'Base', '0xswap']]);

    expect(all.nextBefore).not.toBeNull();
    const older = await stories(`&notable=false&before=${encodeURIComponent(all.nextBefore ?? '')}`);
    expect(older.summary).toBeNull();
    expect(older.stories.map((s) => [s.kind, s.perp?.symbol])).toEqual([['opened', 'BTC']]);
    expect(older.nextBefore).toBeNull();
  });

  it('reads further back when three days hold only small moves', async () => {
    // Before 2.5 hours ago the last three days hold only the small swap: the page reaches the BTC long.
    const page = await stories(`&before=${encodeURIComponent(ago(2.5).toISOString())}`);
    expect(page.stories.map((s) => [s.kind, s.perp?.symbol])).toEqual([['opened', 'BTC']]);
    expect(page.nextBefore).toBeNull();
    expect(new Date(page.from).getTime()).toBeLessThan(ago(120).getTime());
  });

  it('keeps the stories inside the workspace', async () => {
    const carol = await setupAccount(t.app, 'Carol smart money');
    const response = await carol.client.get(`${base()}/stories`);
    expect(errorCode(response)).toBe('NOT_FOUND');
  });
});

describe('positioning (ADR 0033)', () => {
  const coin = `Z${String(Date.now()).slice(-8)}`;
  const asset = `venue:hyperliquid/perp:${coin}`;
  const [steady, bold, followedTrader] = [randomAddress(), randomAddress(), randomAddress()];
  const hour = (hoursAgo: number) => new Date(Math.floor((Date.now() - hoursAgo * HOUR) / HOUR) * HOUR);
  const reading = (ts: Date, longUsd: string, shortUsd: string) => ({
    ts,
    cohort: 'top',
    asset,
    longs: 1,
    shorts: 1,
    longUsd,
    shortUsd,
    traders: 2,
  });

  beforeAll(async () => {
    await owner.db
      .insert(schema.traderCandidates)
      .values([candidate(steady, { displayName: 'Steady' }), candidate(bold, {})]);
    const position = { asset, size: '10', entryPrice: '100', unrealizedPnl: '5', leverage: '2' };
    await owner.db.insert(schema.candidatePositions).values([
      { ...position, address: steady, side: 'long', value: '300000', accountValue: '600000' },
      { ...position, address: bold, side: 'short', value: '100000', accountValue: '50000' },
    ]);
    await owner.db
      .insert(schema.positioningHistory)
      .values([
        reading(hour(0), '300000', '100000'),
        reading(hour(24), '100000', '100000'),
        reading(hour(24 * 7), '0', '50000'),
      ]);
    const view = await follow(followedTrader, 'Followed on Z');
    await owner.db
      .update(schema.trackedAddresses)
      .set({ perpAccountValue: '40000', positionsAt: new Date() })
      .where(eq(schema.trackedAddresses.address, followedTrader));
    await owner.db
      .insert(schema.trackedPerpPositions)
      .values([
        { address: followedTrader, asset, side: 'long', size: '2', value: '20000', unrealizedPnl: '0', leverage: '1' },
      ]);
    expect(view.label).toBe('Followed on Z');
  });

  it('counts the best traders and the followed wallets on each coin, with the change since', async () => {
    const response = await alice.client.get(`${base()}/positioning`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as PositioningResponse;
    expect(body.topTraders).toBe(2);
    expect(body.updatedAt).not.toBeNull();
    expect(body.coins.find((c) => c.asset === asset)).toEqual({
      asset,
      symbol: coin,
      logoUrl: null,
      top: {
        longs: 1,
        shorts: 1,
        longUsd: '300000',
        shortUsd: '100000',
        netUsd: '200000',
        change24h: '200000',
        change7d: '250000',
      },
      followed: { longs: 1, shorts: 0, longUsd: '20000', shortUsd: '0', netUsd: '20000' },
    });
  });

  it('lists who holds the coin, largest first, with the week of readings', async () => {
    const response = await alice.client.get(`${base()}/positioning/coin?coin=${coin}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as PositioningCoinResponse;
    // The reading of a week ago starts just before the week shown.
    expect(body.history.map((h) => h.netUsd)).toEqual(['0', '200000']);
    expect(body.traders.map((t) => [t.name, t.top, t.side, t.valueUsd, t.accountShare, t.followedId !== null])).toEqual(
      [
        ['Steady', true, 'long', '300000', '0.5', false],
        [null, true, 'short', '100000', '2', false],
        ['Followed on Z', false, 'long', '20000', '0.5', true],
      ],
    );
    expect(errorCode(await alice.client.get(`${base()}/positioning/coin?coin=not-a-coin`))).toBe('INVALID_INPUT');
  });

  it('keeps the followed wallets inside the workspace', async () => {
    const dave = await setupAccount(t.app, 'Dave smart money');
    const daveBase = `/api/tenants/${dave.me.tenants[0]?.id ?? ''}/smart-money`;
    const body = (await dave.client.get(`${daveBase}/positioning`)).body as PositioningResponse;
    expect(body.coins.find((c) => c.asset === asset)?.followed).toBeNull();
    expect(errorCode(await dave.client.get(`${base()}/positioning`))).toBe('NOT_FOUND');
  });
});

describe('market context (ADR 0034)', () => {
  const coin = `M${String(Date.now()).slice(-8)}`;
  const asset = `venue:hyperliquid/perp:${coin}`;
  const hour = (hoursAgo: number) => new Date(Math.floor((Date.now() - hoursAgo * HOUR) / HOUR) * HOUR);
  const day = (daysAgo: number) => new Date(Math.floor((Date.now() - daysAgo * 24 * HOUR) / (24 * HOUR)) * 24 * HOUR);
  const figure = (venue: string, metric: string, subject: string, value: string, ts: Date) => ({
    venue,
    metric,
    subject,
    value,
    ts,
  });

  beforeAll(async () => {
    const meeting = new Date(Date.now() + 5 * 24 * HOUR).toISOString().slice(0, 10);
    await owner.db.insert(schema.marketMetrics).values([
      figure('hyperliquid', 'volume-24h', coin, '9000000000000', hour(0)),
      figure('hyperliquid', 'price', coin, '50000', hour(0)),
      figure('hyperliquid', 'price-change-24h', coin, '-0.02', hour(0)),
      figure('hyperliquid', 'funding', coin, '0.00001', hour(0)),
      figure('binance', 'funding', coin, '0.000002', hour(0)),
      figure('hyperliquid', 'open-interest', coin, '1100', hour(0)),
      figure('hyperliquid', 'open-interest', coin, '1000', hour(24)),
      figure('okx', 'open-interest', coin, '2900', hour(0)),
      // Liquidations of the last day are added up; the one of 30 hours ago is not.
      figure('okx', 'liquidations-long', coin, '20', hour(1)),
      figure('okx', 'liquidations-short', coin, '5', hour(2)),
      figure('okx', 'liquidations-long', coin, '900', hour(30)),
      figure('binance', 'top-trader-long-share', coin, '0.7', hour(0)),
      figure('bybit', 'account-long-share', coin, '0.65', hour(0)),
      figure('alternative.me', 'fear-greed', 'market', '20', day(0)),
      figure('alternative.me', 'fear-greed', 'market', '45', day(7)),
      figure('defillama', 'stablecoin-supply', 'market', '110', day(0)),
      figure('defillama', 'stablecoin-supply', 'market', '100', day(30)),
      figure('defillama', 'stablecoin-supply', 'Ethereum', '80', day(0)),
      figure('defillama', 'stablecoin-supply', 'Ethereum', '64', day(7)),
      figure('coingecko', 'market-cap', 'market', '2000', hour(0)),
      figure('coingecko', 'market-cap', 'market', '1600', day(7)),
      figure('coingecko', 'market-cap-change-24h', 'market', '0.005', hour(0)),
      figure('coingecko', 'volume-24h', 'market', '72', hour(0)),
      figure('defillama', 'tvl', 'market', '60', day(0)),
      figure('defillama', 'tvl', 'market', '80', day(30)),
      figure('defillama', 'tvl', 'Base', '4', day(0)),
      figure('defillama', 'tvl', 'Base', '5', day(7)),
      figure('defillama', 'dex-volume-24h', 'market', '54', hour(0)),
      figure('defillama', 'dex-volume-change-7d', 'market', '-0.036', hour(0)),
      figure('defillama', 'dex-volume-24h', 'Orca', '2', hour(0)),
      figure('defillama', 'dex-volume-24h', 'Uniswap', '13', hour(0)),
      figure('defillama', 'dex-volume-change-7d', 'Uniswap', '0.1', hour(0)),
      // Among the largest in an earlier reading, no longer in the last one.
      { ...figure('defillama', 'dex-volume-24h', 'Gone', '9', hour(12)), updatedAt: hour(12) },
      figure('defillama', 'hack-loss', 'Bridge', '100', day(3)),
      figure('defillama', 'hack-loss', 'Exchange', '300', day(5)),
      figure('defillama', 'hack-loss', 'Unknown amount', '0', day(6)),
      figure('defillama', 'hack-loss', 'Month before', '50', day(40)),
      // The same hack under the day it had before DefiLlama corrected it.
      { ...figure('defillama', 'hack-loss', 'Exchange', '300', day(4)), updatedAt: hour(12) },
      figure('coingecko', 'dominance', 'BTC', '0.55', hour(0)),
      figure('coingecko', 'dominance', 'BTC', '0.53', day(7)),
      figure('binance', 'regime', 'BTC', '-1', hour(0)),
      figure('binance', 'return-30d', 'BTC', '-0.3', hour(0)),
      figure('binance', 'sma-200-distance', 'BTC', '-0.25', hour(0)),
      figure('deribit', 'implied-volatility', 'BTC', '60', hour(0)),
      figure('deribit', 'implied-volatility', 'BTC', '50', hour(24)),
      figure('coinbase', 'coinbase-premium', 'BTC', '0.0012', hour(0)),
      figure('deribit', 'skew-25d', 'ETH', '9', hour(0)),
      figure('deribit', 'put-call-ratio', 'ETH', '1.2', hour(0)),
      figure('polymarket', 'fed-decision', `${meeting}|No change`, '0.3', hour(0)),
      figure('polymarket', 'fed-decision', `${meeting}|25 bps cut`, '0.7', hour(0)),
    ]);
    // A signal recorded two days ago, and the price a day after it: one result to measure.
    await owner.db.insert(schema.marketSignals).values({
      kind: 'funding-high',
      subject: coin,
      day: hour(48).toISOString().slice(0, 10),
      detectedAt: hour(48),
      direction: 'down',
      price: '100',
      facts: { fundingYearly: '0.6' },
    });
    await owner.db.insert(schema.marketMetrics).values(figure('hyperliquid', 'price', coin, '90', hour(24)));
    await owner.db.insert(schema.positioningHistory).values({
      ts: hour(0),
      cohort: 'top',
      asset,
      longs: 1,
      shorts: 3,
      longUsd: '1000',
      shortUsd: '4000',
      traders: 4,
    });
  });

  it('describes the market and its most traded coins, next to the best traders', async () => {
    const response = await alice.client.get(`${base()}/market`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as MarketResponse;
    expect(body.updatedAt).not.toBeNull();
    expect(body.coins[0]).toEqual({
      asset,
      symbol: coin,
      logoUrl: null,
      coin,
      price: '50000',
      change24h: '-0.02',
      volume24hUsd: '9000000000000',
      openInterestUsd: '1100',
      openInterestChange24h: '0.1',
      funding: [
        { venue: 'hyperliquid', yearly: '0.0876' },
        { venue: 'binance', yearly: '0.01752' },
      ],
      openInterestTotal: {
        usd: '4000',
        venues: [
          { venue: 'okx', usd: '2900' },
          { venue: 'hyperliquid', usd: '1100' },
        ],
      },
      liquidations24h: { longUsd: '20', shortUsd: '5', venues: [{ venue: 'okx', longUsd: '20', shortUsd: '5' }] },
      crowd: {
        topTraders: '0.7',
        binanceAccounts: null,
        bybitAccounts: '0.65',
        okxAccounts: null,
        takerBuySell: null,
      },
      smartMoney: { longs: 1, shorts: 3, longShare: '0.25', netUsd: '-3000' },
    });
    expect(body.regimes).toEqual([{ coin: 'BTC', regime: 'bear', return30d: '-0.3', sma200Distance: '-0.25' }]);
    expect(body.fearGreed).toMatchObject({ value: '20', weekAgo: '45' });
    expect(body.stablecoins).toEqual({
      valueUsd: '110',
      change7d: null,
      change30d: '0.1',
      history: [expect.objectContaining({ value: '110' })],
      chains: [{ chain: 'Ethereum', valueUsd: '80', change7d: '0.25' }],
    });
    expect(body.marketCap).toMatchObject({
      valueUsd: '2000',
      volume24hUsd: '72',
      change24h: '0.005',
      change7d: '0.25',
      change30d: null,
    });
    expect(body.marketCap?.history.map((h) => h.value)).toEqual(['1600', '2000']);
    expect(body.defiTvl).toMatchObject({
      valueUsd: '60',
      change7d: null,
      change30d: '-0.25',
      chains: [{ chain: 'Base', valueUsd: '4', change7d: '-0.2' }],
    });
    expect(body.dexVolume).toEqual({
      volume24hUsd: '54',
      change7d: '-0.036',
      dexs: [
        { name: 'Uniswap', volume24hUsd: '13', change7d: '0.1' },
        { name: 'Orca', volume24hUsd: '2', change7d: null },
      ],
    });
    expect(body.hacks).toMatchObject({ lostUsd: '400', count: 3, previousUsd: '50' });
    expect(body.hacks?.days).toHaveLength(30);
    expect(body.hacks?.days.map((d) => d.value).filter((v) => v !== '0')).toEqual(['300', '100']);
    expect(body.hacks?.largest.map((h) => [h.name, h.lostUsd])).toEqual([
      ['Exchange', '300'],
      ['Bridge', '100'],
    ]);
    expect(body.volatility).toEqual([{ coin: 'BTC', value: '60', dayAgo: '50' }]);
    expect(body.dominance).toMatchObject({ coin: 'BTC', value: '0.55', dayAgo: null, weekAgo: '0.53' });
    expect(body.dominance?.history.map((h) => h.value)).toEqual(['0.53', '0.55']);
    expect(body.liquidations?.coins).toContainEqual({ coin, longUsd: '20', shortUsd: '5' });
    expect(body.coinbasePremium).toEqual([{ coin: 'BTC', value: '0.0012', dayAgo: null }]);
    expect(body.options).toEqual([{ coin: 'ETH', putCallRatio: '1.2', skew25d: '9', skew25dDayAgo: null }]);
    expect(body.fed?.outcomes.map((o) => [o.outcome, o.probability])).toEqual([
      ['25 bps cut', '0.7'],
      ['No change', '0.3'],
    ]);
  });

  it('shows the signals firing now and how the recorded ones went', async () => {
    const body = (await alice.client.get(`${base()}/market`)).body as MarketResponse;
    const mine = body.signals.filter((s) => s.coin === coin).map((s) => [s.kind, s.direction]);
    expect(mine).toEqual([
      ['smart-vs-crowd', 'down'],
      ['crowd-long', 'down'],
    ]);
    expect(body.signals.filter((s) => s.coin === 'BTC').map((s) => s.kind)).toEqual(
      expect.arrayContaining(['extreme-fear', 'trend', 'coinbase-premium']),
    );
    expect(body.signals).toContainEqual({
      kind: 'options-skew',
      coin: 'ETH',
      direction: 'up',
      facts: { skew25d: '9' },
    });
    const funding = body.trackRecord.rules.find((r) => r.kind === 'funding-high');
    expect(funding?.after1d).toEqual({ count: 1, hitRate: '1', averageReturn: '0.1' });
    expect(body.trackRecord.since).not.toBeNull();
  });

  it('is only for members of the workspace', async () => {
    const erin = await setupAccount(t.app, 'Erin market');
    expect(errorCode(await erin.client.get(`${base()}/market`))).toBe('NOT_FOUND');
  });
});
