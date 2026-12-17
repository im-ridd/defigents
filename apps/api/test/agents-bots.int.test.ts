import type {
  BotDetailResponse,
  BotsResponse,
  BotView,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
} from '@defigents/api-contract';
import { schema, withTenant } from '@defigents/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineWaker } from '../src/agents/trading.ts';
import { FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

class RecordingWaker implements EngineWaker {
  readonly woken: { tenantId: string; walletId: string }[] = [];

  wake(ref: { tenantId: string; walletId: string }): Promise<void> {
    this.woken.push(ref);
    return Promise.resolve();
  }
}

const signer = new FakeSigner();
const waker = new RecordingWaker();
let t: TestApp;
let alice: Account;
let tenant: string;
let bob: TestClient;
let bobTenant: string;
let wallet: ManagedWalletView;

const bots = (workspace = tenant): string => `/api/tenants/${workspace}/agents/bots`;

const START = {
  strategy: 'trend-following',
  version: 1,
  market: 'BTC',
  budget: '1000',
  risk: 'medium',
  sides: 'both',
  mode: 'paper',
};

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function start(body: Record<string, unknown> = {}, client: TestClient = alice.client): Promise<ApiResponse> {
  return client.post(bots(), { ...START, walletId: wallet.id, ...body });
}

async function auditActions(): Promise<string[]> {
  const rows = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
    tx.select({ action: schema.auditLog.action }).from(schema.auditLog).orderBy(schema.auditLog.seq),
  );
  return rows.map((r) => r.action);
}

/** What the engine writes while the bot runs: its books with an open position, its curve, a trade, an event. */
async function engineWrites(botId: string): Promise<void> {
  const ref = { tenantId: tenant };
  const hour = (h: number) => new Date(Date.UTC(2026, 11, 17, h));
  await withTenant(t.database.db, ref, async (tx) => {
    await tx.insert(schema.botState).values({
      botId,
      tenantId: tenant,
      state: {
        strategy: { lastBar: 0 },
        book: {
          ledger: {
            cash: '1010',
            position: {
              side: 'long',
              size: '0.01',
              entryPrice: '100000',
              leverage: 3,
              stop: '97000',
              openedAt: hour(12).getTime(),
            },
          },
        },
        closed: [],
      },
    });
    await tx.insert(schema.botEquity).values([
      { tenantId: tenant, botId, at: hour(11), equity: '1000' },
      { tenantId: tenant, botId, at: hour(12), equity: '1012.5' },
    ]);
    await tx.insert(schema.botTrades).values({
      tenantId: tenant,
      botId,
      side: 'short',
      openedAt: hour(4),
      closedAt: hour(8),
      size: '0.01',
      entryPrice: '101000',
      exitPrice: '100000',
      gross: '10',
      fees: '0.9',
      funding: '-0.1',
      net: '9.2',
      reason: 'exit',
      phase: 'bear',
    });
    await tx.insert(schema.botEvents).values({
      tenantId: tenant,
      botId,
      kind: 'opened',
      message: 'Long 0.01 BTC at 100000, leverage 3x',
      // After the start, which the API wrote just now.
      at: new Date(Date.now() + 1000),
    });
  });
}

beforeAll(async () => {
  t = await startApp({}, { signer, engineWaker: waker });
  alice = await setupAccount(t.app, 'Alice bots');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob bots')).client;
  bobTenant = (await bob.me()).tenants.find((w) => w.id !== tenant)?.id ?? '';
  await signer.initialize('correct horse battery staple, twice');
  const agents = `/api/tenants/${tenant}/agents`;
  expectStatus(await alice.client.post(`${agents}/activate`, { noticeVersion: 1 }), 200);
  const created = (await alice.client.post(`${agents}/wallets`, { name: 'Bots', goal: 'trading' }))
    .body as CreatedManagedWalletResponse;
  const words = created.phrase.split(' ');
  const confirmed = await alice.client.post(`${agents}/wallets/${created.wallet.id}/confirm`, {
    answers: created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' })),
  });
  expectStatus(confirmed, 200);
  wallet = confirmed.body as ManagedWalletView;
});

afterAll(async () => {
  await t.close();
});

describe('bots in paper (Agents 4-6)', () => {
  it('lists the draft strategies and the free wallets in the platform’s own workspace', async () => {
    const response = await alice.client.get(bots());
    expectStatus(response, 200);
    const body = response.body as BotsResponse;
    expect(body.strategies.map((s) => `${s.id} v${String(s.version)}`)).toEqual(['trend-following v1']);
    expect(body.wallets).toEqual([{ id: wallet.id, name: 'Bots', free: true }]);
    expect(body.bots).toEqual([]);
  });

  it('starts a paper bot, wakes the engine, and keeps one bot per wallet', async () => {
    const response = await start();
    expectStatus(response, 200);
    const bot = response.body as BotView;
    expect(bot).toMatchObject({
      walletId: wallet.id,
      walletName: 'Bots',
      strategy: 'trend-following',
      version: 1,
      strategyName: 'Trend following',
      params: { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' },
      mode: 'paper',
      status: 'running',
      equity: null,
      result: null,
      position: null,
      trades: 0,
    });
    expect(waker.woken).toContainEqual({ tenantId: tenant, walletId: wallet.id });
    expect(await auditActions()).toContain('agents.bot-started');

    const again = await start();
    expectStatus(again, 409);
    expect(errorCode(again)).toBe('BOT_EXISTS');
    const overview = (await alice.client.get(bots())).body as BotsResponse;
    expect(overview.wallets[0]?.free).toBe(false);
    expect(overview.bots.map((b) => b.id)).toEqual([bot.id]);
  });

  it('shows what the engine wrote: position, curve, result, trades and log', async () => {
    const [bot] = ((await alice.client.get(bots())).body as BotsResponse).bots;
    if (!bot) throw new Error('no bot');
    await engineWrites(bot.id);
    const response = await alice.client.get(`${bots()}/${bot.id}`);
    expectStatus(response, 200);
    const detail = response.body as BotDetailResponse;
    expect(detail.bot).toMatchObject({
      equity: '1012.5',
      result: '12.5',
      trades: 1,
      position: { side: 'long', size: '0.01', entryPrice: '100000', leverage: 3, stop: '97000' },
    });
    expect(detail.curve.map((p) => p.equity)).toEqual(['1000', '1012.5']);
    expect(detail.trades).toEqual([
      expect.objectContaining({ side: 'short', net: '9.2', reason: 'exit', phase: 'bear', funding: '-0.1' }),
    ]);
    expect(detail.events.map((e) => e.kind)).toEqual(['opened', 'started']);
    expect(detail.events[1]?.message).toContain('Started in paper: Trend following v1 on BTC');
  });

  it('stops the bot (once), which frees the wallet for the next one', async () => {
    const [bot] = ((await alice.client.get(bots())).body as BotsResponse).bots;
    if (!bot) throw new Error('no bot');
    const stopped = await alice.client.post(`${bots()}/${bot.id}/stop`, {});
    expectStatus(stopped, 200);
    expect(stopped.body).toMatchObject({ status: 'stopped', reason: 'Stopped by the user' });
    expect((stopped.body as BotView).stoppedAt).not.toBeNull();
    expectStatus(await alice.client.post(`${bots()}/${bot.id}/stop`, {}), 200);
    const detail = (await alice.client.get(`${bots()}/${bot.id}`)).body as BotDetailResponse;
    expect(detail.events.filter((e) => e.kind === 'stopped')).toHaveLength(1);
    expect(await auditActions()).toContain('agents.bot-stopped');
    expectStatus(await start({ risk: 'low', sides: 'long' }), 200);
  });

  it('refuses parameters the strategy does not expose', async () => {
    const response = await alice.client.post(bots(), { ...START, walletId: wallet.id, market: 'DOGE' });
    expect(errorCode(response)).toBe('INVALID_BOT_PARAMS');
  });

  it('keeps draft strategies to the platform’s own workspaces, and bots to their workspace', async () => {
    expect(errorCode(await bob.get(bots()))).toBe('NOT_FOUND');
    const own = (await bob.get(bots(bobTenant))).body as BotsResponse;
    expect(own.strategies).toEqual([]);
    expect(own.bots).toEqual([]);
    const [bot] = ((await alice.client.get(bots())).body as BotsResponse).bots;
    expect(errorCode(await bob.post(`${bots()}/${bot?.id ?? ''}/stop`, {}))).toBe('NOT_FOUND');
  });
});
