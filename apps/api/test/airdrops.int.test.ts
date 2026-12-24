import type {
  AirdropAlertsResponse,
  AirdropCardBody,
  AirdropCardResponse,
  AirdropSavedResponse,
  AirdropsResponse,
  CreateInviteResponse,
  WalletSummary,
} from '@defigents/api-contract';
import { saveAirdropFacts, schema, withTenant } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const DAY = 86_400_000;
const day = (daysFromNow: number): string => new Date(Date.now() + daysFromNow * DAY).toISOString().slice(0, 10);

let t: TestApp;
/** Facts readings asked of the worker. */
let factsKickoffs = 0;
/** Venue readings asked of the worker. */
let venueKickoffs = 0;
/** Points readings asked of the worker (A10). */
let pointsKickoffs = 0;
/** The platform's own account (setup link): curates the catalog. */
let alice: Account;
let aliceTenant: string;
/** An invited account: reads the catalog, tracks in its own workspace, curates nothing. */
let bob: TestClient;
let bobTenant: string;

const card = (name: string, extra: Partial<AirdropCardBody> = {}): AirdropCardBody => ({
  name,
  ticker: null,
  category: 'perp_dex',
  status: 'farming',
  chains: ['Solana'],
  raisedUsd: '12000000',
  backers: ['Big Fund'],
  cost: 'low',
  why: 'Strong team and funding.',
  links: [{ label: 'App', url: 'https://example.com/app' }],
  deadlines: [],
  sourceUrl: 'https://t.me/s/example/42',
  defillama: null,
  coingecko: null,
  contracts: [],
  venue: null,
  published: true,
  tasks: [
    { title: 'Trade weekly', url: null, repeat: 'weekly' },
    { title: 'Check in', url: 'https://example.com/daily', repeat: 'daily' },
    { title: 'Join Discord', url: null, repeat: 'once' },
  ],
  ...extra,
});

function withoutState(body: AirdropCardBody): AirdropCardBody {
  const copy = { ...body };
  delete copy.published;
  return copy;
}

async function create(client: TestClient, body: AirdropCardBody): Promise<string> {
  const response = await client.post('/api/operator/airdrops', body);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return (response.body as AirdropSavedResponse).id;
}

async function list(client: TestClient, tenant: string): Promise<AirdropsResponse> {
  const response = await client.get(`/api/tenants/${tenant}/airdrops`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as AirdropsResponse;
}

async function read(client: TestClient, tenant: string, id: string): Promise<AirdropCardResponse> {
  const response = await client.get(`/api/tenants/${tenant}/airdrops/${id}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as AirdropCardResponse;
}

beforeAll(async () => {
  t = await startApp(
    {},
    {
      airdropFactsKickoff: () => {
        factsKickoffs++;
        return Promise.resolve();
      },
      airdropVenuesKickoff: () => {
        venueKickoffs++;
        return Promise.resolve();
      },
      airdropPointsKickoff: () => {
        pointsKickoffs++;
        return Promise.resolve();
      },
    },
  );
  alice = await setupAccount(t.app, 'Alice airdrops');
  aliceTenant = alice.me.tenants[0]?.id ?? '';
  const invite = await alice.client.post('/api/invites', { note: 'Bob' });
  const accepted = await acceptInvite(t.app, (invite.body as CreateInviteResponse).url, 'Bob airdrops');
  expect(accepted.status).toBe(200);
  bob = accepted.client;
  bobTenant = (await bob.me()).tenants[0]?.id ?? '';
});

afterAll(async () => {
  await t.close();
});

describe('airdrops (ADR 0037)', () => {
  let id: string;

  it('only the platform account curates; everyone reads the same catalog', async () => {
    expect(errorCode(await bob.post('/api/operator/airdrops', card('Bobdrop')))).toBe('NOT_FOUND');
    id = await create(alice.client, card('Pacifica', { deadlines: [{ what: 'Season ends', date: day(20) }] }));
    const soon = await create(alice.client, card('Soonish', { deadlines: [{ what: 'Snapshot', date: day(3) }] }));
    expect(errorCode(await alice.client.post('/api/operator/airdrops', card('pacifica')))).toBe('AIRDROP_EXISTS');

    const seen = await list(bob, bobTenant);
    const ids = seen.projects.map((p) => p.id);
    // Upcoming deadlines first, earliest first.
    expect(ids.indexOf(soon)).toBeLessThan(ids.indexOf(id));
    expect(seen.projects.find((p) => p.id === id)).toMatchObject({
      name: 'Pacifica',
      raisedUsd: '12000000',
      nextDeadline: { what: 'Season ends', date: day(20) },
      tasks: 3,
      tasksDone: 0,
      tracking: null,
    });
    // The curator also sees the drafts (A8), which other tests may have left: the rest is the same.
    const curated = (await list(alice.client, aliceTenant)).projects.filter((p) => p.published);
    expect(curated).toEqual(seen.projects);
  });

  it('refuses links that are not https', async () => {
    const response = await alice.client.post(
      '/api/operator/airdrops',
      card('Badlink', { links: [{ label: 'x', url: 'javascript:alert(1)' }] }),
    );
    expect(response.status).toBe(400);
  });

  it('keeps what each workspace tracks to itself, tasks counted by how often they repeat', async () => {
    const wallet = await alice.client.post(`/api/tenants/${aliceTenant}/wallets`, {
      family: 'eip155',
      address: VITALIK,
      label: 'Farm',
    });
    expect(wallet.status, JSON.stringify(wallet.body)).toBe(201);
    const walletId = (wallet.body as WalletSummary).id;
    const tasks = (await read(alice.client, aliceTenant, id)).taskList;
    const saved = await alice.client.put(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`, {
      state: 'farming',
      // Bob's tenant id is not one of Alice's wallets: dropped.
      walletIds: [walletId, bobTenant],
      tasksDone: tasks.map((task) => task.id),
      spentUsd: '25.5',
      notes: 'Main account',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const mine = await read(alice.client, aliceTenant, id);
    expect(mine.mine).toMatchObject({
      state: 'farming',
      walletIds: [walletId],
      spentUsd: '25.5',
      notes: 'Main account',
    });
    expect(mine.taskList.every((task) => task.done)).toBe(true);
    expect(mine.tasksDone).toBe(3);

    const theirs = await read(bob, bobTenant, id);
    expect(theirs.mine).toBeNull();
    expect(theirs.taskList.some((task) => task.done)).toBe(false);
    expect(errorCode(await bob.get(`/api/tenants/${aliceTenant}/airdrops/${id}`))).toBe('NOT_FOUND');
    expect(
      errorCode(
        await bob.put(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`, {
          state: 'farming',
          walletIds: [],
          tasksDone: [],
          spentUsd: null,
          notes: null,
        }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('keeps the tasks given back with their id when a card is edited, and what was checked on them', async () => {
    const before = await read(alice.client, aliceTenant, id);
    const [weekly, , once] = before.taskList;
    const edited = await alice.client.put(
      `/api/operator/airdrops/${id}`,
      card('Pacifica', {
        status: 'snapshot',
        tasks: [
          { id: once?.id, title: 'Join Discord', url: null, repeat: 'once' },
          { title: 'Refer a friend', url: null, repeat: 'once' },
          { id: weekly?.id, title: 'Trade every week', url: null, repeat: 'weekly' },
        ],
      }),
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const after = await read(alice.client, aliceTenant, id);
    expect(after.status).toBe('snapshot');
    expect(after.taskList.map((task) => [task.title, task.done])).toEqual([
      ['Join Discord', true],
      ['Refer a friend', false],
      ['Trade every week', true],
    ]);
    expect(after.tasksDone).toBe(2);
    expect(errorCode(await bob.put(`/api/operator/airdrops/${id}`, card('Pacifica')))).toBe('NOT_FOUND');
  });

  it('keeps the volume a trading task takes, changes it and takes it away', async () => {
    const trading = {
      volumeUsd: '1000',
      everyDays: 7,
      until: null,
      askedBy: 'campaign',
      campaign: null,
      noPlan: 'Bots are banned.',
    } as const;
    const trade = { title: 'Trade weekly', url: null, repeat: 'weekly', kind: 'trading' } as const;
    const join = { title: 'Join Discord', url: null, repeat: 'once' } as const;
    const made = await create(alice.client, card('Volumes', { tasks: [{ ...trade, trading }, join] }));
    const goals = async () => (await read(bob, bobTenant, made)).taskList.map((task) => task.trading);
    expect(await goals()).toEqual([trading, null]);

    const taskId = (await read(bob, bobTenant, made)).taskList[0]?.id;
    const save = (change: object | null) =>
      alice.client.put(
        `/api/operator/airdrops/${made}`,
        card('Volumes', { tasks: [{ ...trade, id: taskId, ...change }] }),
      );
    const plan = { ...trading, until: '2027-01-31', askedBy: 'us', campaign: 'arch', noPlan: null };
    expect((await save({ trading: plan })).status).toBe(200);
    expect(await goals()).toEqual([plan]);
    expect((await save({ trading: { ...plan, noPlan: 'Both' } })).status).toBe(400);
    expect((await save(null)).status).toBe(200);
    expect(await goals()).toEqual([null]);
  });

  it('keeps a timeline of updates, newest first, curated by the platform account', async () => {
    const add = (client: TestClient, text: string, postedAt: string) =>
      client.post(`/api/operator/airdrops/${id}/updates`, { text, postedAt, sourceUrl: null });
    expect((await add(alice.client, 'Season 1 announced', '2026-11-01T10:00:00Z')).status).toBe(200);
    const second = await add(alice.client, 'Snapshot date set', '2026-12-01T10:00:00Z');
    expect(second.status).toBe(200);
    expect(errorCode(await add(bob, 'Spam', '2026-12-02T10:00:00Z'))).toBe('NOT_FOUND');
    const card1 = await read(bob, bobTenant, id);
    expect(card1.updates.map((u) => u.text)).toEqual(['Snapshot date set', 'Season 1 announced']);

    const updateId = (second.body as AirdropSavedResponse).id;
    expect(errorCode(await bob.delete(`/api/operator/airdrops/${id}/updates/${updateId}`))).toBe('NOT_FOUND');
    expect((await alice.client.delete(`/api/operator/airdrops/${id}/updates/${updateId}`)).status).toBe(200);
    expect((await read(bob, bobTenant, id)).updates.map((u) => u.text)).toEqual(['Season 1 announced']);
  });

  it('keeps the ids the facts are read by, asks for a reading, and shows the facts read', async () => {
    const before = factsKickoffs;
    expect(errorCode(await alice.client.post('/api/operator/airdrops', card('Bad id', { defillama: '../x' })))).toBe(
      'INVALID_INPUT',
    );
    const factsId = await create(alice.client, card('Facts Perp', { defillama: ' Facts-Perp ', coingecko: 'facts' }));
    expect(factsKickoffs).toBe(before + 1);
    expect(await read(bob, bobTenant, factsId)).toMatchObject({
      defillama: 'facts-perp',
      coingecko: 'facts',
      facts: null,
    });

    await saveAirdropFacts(t.database.db, factsId, {
      defillamaSlug: 'facts-perp',
      defillamaName: 'Facts Perp',
      matchedBy: 'card',
      tvlUsd: '20000000',
      tvlChange30d: '-3.5',
      firstTvlAt: new Date('2026-09-01T00:00:00Z'),
      raises: [
        {
          at: '2026-05-01T00:00:00.000Z',
          round: 'Seed',
          amountUsd: '1500000',
          valuationUsd: null,
          leadInvestors: ['Fund Alpha'],
          otherInvestors: [],
        },
      ],
      hacks: [],
      coingeckoId: 'facts',
      tokenSymbol: 'FCT',
      tokenPriceUsd: '0.5',
      marketCapUsd: null,
    });
    const { facts } = await read(bob, bobTenant, factsId);
    expect(facts).toMatchObject({
      defillama: { slug: 'facts-perp', url: 'https://defillama.com/protocol/facts-perp', matchedBy: 'card' },
      tvlUsd: '20000000',
      tvlChange30d: '-3.5',
      since: '2026-05-01T00:00:00.000Z',
      raises: [{ date: '2026-05-01T00:00:00.000Z', amountUsd: '1500000', leadInvestors: ['Fund Alpha'] }],
      token: { symbol: 'FCT', priceUsd: '0.5', url: 'https://www.coingecko.com/en/coins/facts' },
    });
    expect((await alice.client.delete(`/api/operator/airdrops/${factsId}`)).status).toBe(200);
  });

  it("shows what the workspace's wallets did with the card's contracts, from their history", async () => {
    const contract = '0x00000000000000000000000000000000000000AA';
    const program = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';
    const saved = await alice.client.put(
      `/api/operator/airdrops/${id}`,
      card('Pacifica', { contracts: [contract, program, contract] }),
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const before = await read(alice.client, aliceTenant, id);
    expect(before.contracts).toEqual([contract.toLowerCase(), program]);
    expect(before.activity).toMatchObject({ transactions: 0, lastAt: null, feesUsd: '0', costUsd: '25.5' });

    const walletId = before.mine?.walletIds[0] ?? '';
    const sent = (hash: string, ts: string, extra: Partial<typeof schema.walletTransactions.$inferInsert> = {}) => ({
      tenantId: aliceTenant,
      walletId,
      chainId: 'eip155:1',
      hash,
      blockNumber: 1n,
      ts: new Date(ts),
      status: 'success',
      kind: 'contract',
      fee: '21000000000000',
      feeAssetId: 'eip155:1/slip44:60',
      counterparty: contract.toLowerCase(),
      complete: true,
      source: 'test',
      ...extra,
    });
    await withTenant(t.database.db, { tenantId: aliceTenant, userId: alice.me.user.id }, (tx) =>
      tx.insert(schema.walletTransactions).values([
        sent('0x01', '2026-11-01T10:00:00Z'),
        sent('0x02', '2026-11-20T10:00:00Z', { counterparty: null, programs: ['Other111', program] }),
        // Someone else sent it, and another contract: neither counts.
        sent('0x03', '2026-11-25T10:00:00Z', { fee: null }),
        sent('0x04', '2026-11-26T10:00:00Z', { counterparty: '0x00000000000000000000000000000000000000bb' }),
      ]),
    );
    const after = await read(alice.client, aliceTenant, id);
    expect(after.lastActivityAt).toBe('2026-11-20T10:00:00.000Z');
    expect(after.activity).toEqual({
      transactions: 2,
      wallets: 1,
      firstAt: '2026-11-01T10:00:00.000Z',
      lastAt: '2026-11-20T10:00:00.000Z',
      // No ETH price in the test database: the fees are counted, not valued.
      feesUsd: '0',
      unpricedFees: 2,
      costUsd: '25.5',
    });
    const listed = (await list(alice.client, aliceTenant)).projects.find((p) => p.id === id);
    expect(listed?.lastActivityAt).toBe('2026-11-20T10:00:00.000Z');
    // Another workspace sees the contracts, not Alice's activity.
    expect(await read(bob, bobTenant, id)).toMatchObject({ lastActivityAt: null, activity: { transactions: 0 } });
  });

  it("shows the trading of the workspace's wallets on the card's venue, and what each point cost", async () => {
    const before = await read(alice.client, aliceTenant, id);
    const saved = await alice.client.put(
      `/api/operator/airdrops/${id}`,
      card('Pacifica', { contracts: before.contracts, venue: 'pacifica' }),
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const unread = await read(alice.client, aliceTenant, id);
    expect(unread.venue).toBe('pacifica');
    expect(unread.trading).toMatchObject({ accounts: 0, fills: 0, volumeUsd: '0', complete: false, checkedAt: null });
    expect(unread.costs).toEqual({ totalUsd: '25.5', points: null, perPointUsd: null });

    const walletId = unread.mine?.walletIds[0] ?? '';
    const kickoffs = venueKickoffs;
    const tracked = await alice.client.put(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`, {
      state: 'farming',
      walletIds: [walletId],
      tasksDone: [],
      spentUsd: '25.5',
      points: '1000',
      notes: null,
    });
    expect(tracked.status, JSON.stringify(tracked.body)).toBe(200);
    // Tracking a card with a venue has its wallets' trading read at once.
    expect(venueKickoffs).toBe(kickoffs + 1);
    const recent = new Date(Date.now() - 2 * DAY);
    const fill = (fillId: string, at: Date, notionalUsd: string, feeUsd: string) => ({
      tenantId: aliceTenant,
      walletId,
      venue: 'pacifica',
      fillId,
      at,
      notionalUsd,
      feeUsd,
      pnlUsd: `-${feeUsd}`,
    });
    await withTenant(t.database.db, { tenantId: aliceTenant, userId: alice.me.user.id }, async (tx) => {
      await tx
        .insert(schema.venueFills)
        .values([fill('1', new Date('2026-01-05T10:00:00Z'), '500', '0.2'), fill('2', recent, '1000.125', '0.4')]);
      await tx.insert(schema.venueAccounts).values({
        tenantId: aliceTenant,
        walletId,
        venue: 'pacifica',
        found: true,
        equityUsd: '120.5',
        pnlUsd: '-3.25',
        newestAt: recent,
        complete: true,
        checkedAt: new Date('2026-12-01T00:00:00Z'),
      });
    });

    const after = await read(alice.client, aliceTenant, id);
    expect(after.trading).toEqual({
      venue: 'pacifica',
      accounts: 1,
      fills: 2,
      volumeUsd: '1500.13',
      volume7dUsd: '1000.13',
      feesUsd: '0.6',
      realizedPnlUsd: '-0.6',
      equityUsd: '120.5',
      pnlUsd: '-3.25',
      firstAt: '2026-01-05T10:00:00.000Z',
      lastAt: recent.toISOString(),
      complete: true,
      checkedAt: '2026-12-01T00:00:00.000Z',
    });
    // The network fees have no price in the test database: the venue's fees and what was spent count.
    expect(after.costs).toEqual({ totalUsd: '26.1', points: '1000', perPointUsd: '0.0261' });
    expect(after.mine?.points).toBe('1000');
    expect(after.lastActivityAt).toBe(recent.toISOString());
    const listed = (await list(alice.client, aliceTenant)).projects.find((p) => p.id === id);
    expect(listed?.lastActivityAt).toBe(recent.toISOString());
    // Another workspace sees the venue, not Alice's trading.
    expect((await read(bob, bobTenant, id)).trading).toMatchObject({ fills: 0, accounts: 0 });
  });

  it('alerts the claim and the coming deadlines of a tracked card and the rewards waiting, until dismissed', async () => {
    const before = await read(alice.client, aliceTenant, id);
    const deadlines = [
      { what: 'Claim closes', date: day(3) },
      { what: 'Far away', date: day(30) },
    ];
    const saved = await alice.client.put(
      `/api/operator/airdrops/${id}`,
      card('Pacifica', { contracts: before.contracts, venue: 'pacifica', status: 'claim', deadlines }),
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const walletId = before.mine?.walletIds[0] ?? '';
    await withTenant(t.database.db, { tenantId: aliceTenant, userId: alice.me.user.id }, (tx) =>
      tx.insert(schema.claimableRewards).values({
        tenantId: aliceTenant,
        walletId,
        source: 'merkl',
        chainId: 'eip155:1',
        assetId: 'eip155:1/erc20:0xb755506531786c8ac63b756bab1ac387bacb0c04',
        symbol: 'ZARP',
        decimals: 18,
        claimable: '1930798206241000000',
        pending: '0',
        priceUsd: '0.5',
      }),
    );
    const alerts = async (client: TestClient, tenant: string) => {
      const response = await client.get(`/api/tenants/${tenant}/airdrops/alerts`);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body as AirdropAlertsResponse;
    };

    const mine = await alerts(alice.client, aliceTenant);
    expect(mine.alerts.map((a) => [a.kind, a.projectId, a.deadline])).toEqual([
      ['claim', id, null],
      ['deadline', id, deadlines[0]],
    ]);
    expect(mine.rewards).toMatchObject([{ walletId, symbol: 'ZARP', claimable: '1.930798206241', valueUsd: '0.97' }]);
    expect(mine.rewardsValueUsd).toBe('0.97');
    // Another workspace has its own alerts, and none of Alice's.
    expect(await alerts(bob, bobTenant)).toEqual({ alerts: [], rewards: [], rewardsValueUsd: '0' });
    expect(errorCode(await bob.get(`/api/tenants/${aliceTenant}/airdrops/alerts`))).toBe('NOT_FOUND');

    const claim = mine.alerts[0]?.key ?? '';
    const dismissed = await alice.client.post(`/api/tenants/${aliceTenant}/airdrops/alerts/dismiss`, { key: claim });
    expect(dismissed.status, JSON.stringify(dismissed.body)).toBe(200);
    expect((await alerts(alice.client, aliceTenant)).alerts.map((a) => a.kind)).toEqual(['deadline']);
  });

  it('stops tracking, and removes a card with what every workspace noted about it', async () => {
    expect((await alice.client.delete(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`)).status).toBe(200);
    expect((await read(alice.client, aliceTenant, id)).mine).toBeNull();
    await alice.client.put(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`, {
      state: 'watching',
      walletIds: [],
      tasksDone: [],
      spentUsd: null,
      notes: null,
    });

    expect(errorCode(await bob.delete(`/api/operator/airdrops/${id}`))).toBe('NOT_FOUND');
    expect((await alice.client.delete(`/api/operator/airdrops/${id}`)).status).toBe(200);
    expect(errorCode(await alice.client.get(`/api/tenants/${aliceTenant}/airdrops/${id}`))).toBe('NOT_FOUND');
    expect((await list(alice.client, aliceTenant)).projects.map((p) => p.id)).not.toContain(id);
  });
});

describe('curated cards (A8, ADR 0038)', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

  it('keeps a draft to the curator until it is published, with every field of the card', async () => {
    const id = await create(
      alice.client,
      card('Draftdrop', {
        published: false,
        tagline: 'A points program on a new chain',
        priority: 'high',
        risks: ['Team is anonymous'],
        requirements: ['wallet', 'x', 'wallet'],
        capital: '$100-500',
        timeNeeded: '10 minutes a day',
        keyFacts: [{ label: 'Airdrop', value: '30% of supply', sourceUrl: 'https://example.com/t', asOf: day(-1) }],
        reviewedAt: day(0),
        links: [{ label: 'Docs', url: 'https://example.com/docs', kind: 'docs' }],
        tasks: [{ title: 'Post on X', url: null, repeat: 'weekly', kind: 'social' }],
      }),
    );
    expect((await list(bob, bobTenant)).projects.map((p) => p.id)).not.toContain(id);
    expect(errorCode(await bob.get(`/api/tenants/${bobTenant}/airdrops/${id}`))).toBe('NOT_FOUND');
    expect((await list(alice.client, aliceTenant)).projects.find((p) => p.id === id)).toMatchObject({
      published: false,
      priority: 'high',
      tagline: 'A points program on a new chain',
      logoVersion: null,
    });
    expect(await read(alice.client, aliceTenant, id)).toMatchObject({
      risks: ['Team is anonymous'],
      requirements: ['wallet', 'x'],
      capital: '$100-500',
      timeNeeded: '10 minutes a day',
      keyFacts: [{ label: 'Airdrop', value: '30% of supply', sourceUrl: 'https://example.com/t', asOf: day(-1) }],
      reviewedAt: day(0),
      links: [{ label: 'Docs', url: 'https://example.com/docs', kind: 'docs' }],
      taskList: [{ title: 'Post on X', repeat: 'weekly', kind: 'social' }],
    });

    const path = `/api/operator/airdrops/${id}/publish`;
    expect(errorCode(await bob.post(path, { published: true }))).toBe('NOT_FOUND');
    expect((await alice.client.post(path, { published: true })).status).toBe(200);
    expect((await read(bob, bobTenant, id)).published).toBe(true);
  });

  it('serves the logo the curator uploads, and refuses what is not the image it says', async () => {
    const id = (await list(alice.client, aliceTenant)).projects.find((p) => p.name === 'Draftdrop')?.id ?? '';
    const path = `/api/operator/airdrops/${id}/logo`;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
    expect(errorCode(await alice.client.put(path, { mime: 'image/png', data: svg }))).toBe('INVALID_LOGO');
    expect(errorCode(await bob.put(path, { mime: 'image/png', data: PNG.toString('base64') }))).toBe('NOT_FOUND');
    expect((await alice.client.put(path, { mime: 'image/png', data: PNG.toString('base64') })).status).toBe(200);

    const version = (await read(bob, bobTenant, id)).logoVersion;
    expect(version).not.toBeNull();
    const logo = await bob.getRaw(`/api/airdrops/${id}/logo?v=${version ?? ''}`);
    expect(logo.status).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.bytes).toEqual(PNG);

    expect((await alice.client.delete(path)).status).toBe(200);
    expect((await bob.getRaw(`/api/airdrops/${id}/logo`)).status).toBe(404);
  });

  it('keeps the points typed each day as the history of the workspace', async () => {
    const id = (await list(alice.client, aliceTenant)).projects.find((p) => p.name === 'Draftdrop')?.id ?? '';
    const track = (points: string | null) =>
      alice.client.put(`/api/tenants/${aliceTenant}/airdrops/${id}/tracking`, {
        state: 'farming',
        walletIds: [],
        tasksDone: [],
        spentUsd: null,
        points,
        notes: null,
      });
    expect((await track('100')).status).toBe(200);
    expect((await track('250.5')).status).toBe(200);
    expect((await track(null)).status).toBe(200);
    expect((await read(alice.client, aliceTenant, id)).pointsHistory).toEqual([{ day: day(0), points: '250.5' }]);
    expect((await read(bob, bobTenant, id)).pointsHistory).toEqual([]);
  });
});

describe('farming (A9, ADR 0038)', () => {
  const REFERRAL = { url: 'https://example.com/r/ours', code: 'OURS', benefit: '+5% points' };
  let id: string;

  it('keeps our referral, and the published state of a card replaced without one', async () => {
    // No `published`: a new card is a draft, a card replaced keeps its state.
    const noState = withoutState(card('Reffi', { referral: REFERRAL }));
    id = await create(alice.client, noState);
    expect((await list(alice.client, aliceTenant)).projects.find((p) => p.id === id)?.published).toBe(false);
    expect((await alice.client.post(`/api/operator/airdrops/${id}/publish`, { published: true })).status).toBe(200);

    const replaced = await alice.client.put(`/api/operator/airdrops/${id}`, { ...noState, why: 'Shorter.' });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(await read(bob, bobTenant, id)).toMatchObject({ published: true, why: 'Shorter.', referral: REFERRAL });

    const noReferral = await alice.client.put(`/api/operator/airdrops/${id}`, { ...noState, referral: null });
    expect(noReferral.status).toBe(200);
    expect((await read(bob, bobTenant, id)).referral).toBeNull();
    const plain = { ...noState, referral: { url: 'http://example.com/r/ours' } };
    expect(errorCode(await alice.client.put(`/api/operator/airdrops/${id}`, plain))).toBe('INVALID_INPUT');
  });

  it('keeps the accounts on the project, never what looks like a key', async () => {
    const path = `/api/tenants/${bobTenant}/airdrops/${id}/tracking`;
    const body = { state: 'farming', walletIds: [], tasksDone: [], spentUsd: null, notes: null };
    const account = { label: 'Deposit wallet', address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' };
    expect((await bob.put(path, { ...body, accounts: [account] })).status).toBe(200);
    expect((await read(bob, bobTenant, id)).mine?.accounts).toEqual([account]);
    // A save without accounts (a task checked) keeps them.
    expect((await bob.put(path, body)).status).toBe(200);
    expect((await read(bob, bobTenant, id)).mine?.accounts).toEqual([account]);

    const key = { label: 'Oops', address: `0x${'ab'.repeat(32)}` };
    expect(errorCode(await bob.put(path, { ...body, accounts: [key] }))).toBe('INVALID_INPUT');
    const seed = { label: 'Oops', address: 'word word word' };
    expect(errorCode(await bob.put(path, { ...body, accounts: [seed] }))).toBe('INVALID_INPUT');
  });

  it('logs the tasks checked each day, and takes out one unchecked', async () => {
    const path = `/api/tenants/${bobTenant}/airdrops/${id}/tracking`;
    const tasks = (await read(bob, bobTenant, id)).taskList;
    const ids = tasks.map((task) => task.id);
    const body = { state: 'farming', walletIds: [], spentUsd: null, notes: null };
    expect((await bob.put(path, { ...body, tasksDone: ids })).status).toBe(200);
    // Saving the same again logs nothing twice.
    expect((await bob.put(path, { ...body, tasksDone: ids })).status).toBe(200);
    expect((await bob.put(path, { ...body, tasksDone: ids.slice(1) })).status).toBe(200);

    const seen = await read(bob, bobTenant, id);
    expect(seen.farmLog).toEqual([{ day: day(0), tasks: ['Check in', 'Join Discord'], points: null }]);
    expect(seen.farming).toEqual({ days: 1, weeks: 1, firstDay: day(0) });
    expect((await list(bob, bobTenant)).projects.find((p) => p.id === id)?.lastFarmedDay).toBe(day(0));
    expect((await read(alice.client, aliceTenant, id)).farmLog).toEqual([]);
  });

  it('notes the points from the list, tracking a card not tracked yet', async () => {
    const path = `/api/tenants/${aliceTenant}/airdrops/${id}/points`;
    expect(errorCode(await bob.post(path, { points: '10' }))).toBe('NOT_FOUND');
    expect(errorCode(await alice.client.post(path, { points: '-1' }))).toBe('INVALID_INPUT');
    expect((await alice.client.post(path, { points: '1200.5' })).status).toBe(200);

    const seen = (await list(alice.client, aliceTenant)).projects.find((p) => p.id === id);
    expect(seen).toMatchObject({
      tracking: 'farming',
      points: '1200.5',
      pointsDay: day(0),
      pointsWeekAgo: null,
      lastFarmedDay: day(0),
    });
    const mine = await read(alice.client, aliceTenant, id);
    expect(mine.farmLog).toEqual([{ day: day(0), tasks: [], points: '1200.5' }]);
    expect(mine.pointsHistory).toEqual([{ day: day(0), points: '1200.5' }]);
  });
});

describe('points read by address (A10, ADR 0038)', () => {
  it('names the program, asks for a reading once tracked, and tells points read from points typed', async () => {
    const id = await create(alice.client, card('Readpoints', { pointsSource: 'imperial' }));
    expect((await read(bob, bobTenant, id)).pointsSource).toBe('imperial');

    const path = `/api/tenants/${bobTenant}/airdrops/${id}/tracking`;
    const body = { state: 'farming', walletIds: [], tasksDone: [], spentUsd: null, notes: null };
    const kickoffs = pointsKickoffs;
    expect((await bob.put(path, body)).status).toBe(200);
    expect(pointsKickoffs).toBe(kickoffs + 1);
    // A card skipped is not read.
    expect((await bob.put(path, { ...body, state: 'skipped' })).status).toBe(200);
    expect(pointsKickoffs).toBe(kickoffs + 1);
    expect((await bob.put(path, body)).status).toBe(200);

    // The worker's reading, as it saves it.
    const bobUser = (await bob.me()).user.id;
    await withTenant(t.database.db, { tenantId: bobTenant, userId: bobUser }, async (tx) => {
      await tx
        .insert(schema.airdropPoints)
        .values({ tenantId: bobTenant, projectId: id, day: day(-1), points: '250.5', source: 'read' });
    });
    expect((await list(bob, bobTenant)).projects.find((p) => p.id === id)).toMatchObject({
      pointsSource: 'imperial',
      pointsRead: true,
      pointsDay: day(-1),
      // A reading is not farming: nothing done yet.
      lastFarmedDay: null,
    });
    expect((await read(bob, bobTenant, id)).farming.days).toBe(0);

    // Points typed on top are typed: the next reading takes over again.
    expect((await bob.post(`/api/tenants/${bobTenant}/airdrops/${id}/points`, { points: '300' })).status).toBe(200);
    const typed = await read(bob, bobTenant, id);
    expect(typed).toMatchObject({ pointsRead: false, points: '300', pointsDay: day(0) });
    expect(typed.pointsHistory).toEqual([
      { day: day(-1), points: '250.5' },
      { day: day(0), points: '300' },
    ]);

    // A card without a program never says its points are read.
    expect(
      (await list(alice.client, aliceTenant)).projects.every((p) => p.pointsSource !== null || !p.pointsRead),
    ).toBe(true);
  });

  it('refuses a program it cannot read', async () => {
    const refused = await alice.client.post('/api/operator/airdrops', {
      ...card('Unknownpoints'),
      pointsSource: 'elsewhere',
    });
    expect(errorCode(refused)).toBe('INVALID_INPUT');
  });
});
