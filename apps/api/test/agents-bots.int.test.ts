import { randomUUID } from 'node:crypto';
import type {
  BotDetailResponse,
  BotsResponse,
  BotView,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
  OperatorStrategiesResponse,
  OperatorStrategy,
  StrategyCatalogResponse,
} from '@defigents/api-contract';
import {
  createTelegramLinkCode,
  dueAlerts,
  linkTelegramChat,
  recordMarketCandles,
  schema,
  withTenant,
  withUser,
} from '@defigents/db';
import { decimal, HYPERLIQUID, hyperliquidPriceRule, lotOfDecimals, perpAssetId } from '@defigents/core';
import { bindStrategy, catalogStrategy, parseBotParams, strategyPlan, type StrategyState } from '@defigents/strategies';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BtcSwingsReader } from '../src/agents/btc-swings.ts';
import { MAX_PAPER_BOTS } from '../src/agents/bots-repository.ts';
import type { EngineWaker } from '../src/agents/trading.ts';
import { FakeVenueGateway } from './support/fake-network.ts';
import { FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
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
const venue = new FakeVenueGateway();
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
              trailing: { best: '101000', activation: null, distance: { unit: 'price', value: '3000' } },
              breakeven: null,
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

/** A bot of `days` ago, as the operator would have left it running. */
async function oldBot(mode: 'paper' | 'live', days: number, trade: boolean): Promise<string> {
  const old = await newWallet(`Old ${mode}`);
  const since = new Date(Date.now() - days * 86_400_000);
  return withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
    const [bot] = await tx
      .insert(schema.bots)
      .values({
        tenantId: tenant,
        walletId: old.id,
        strategy: 'trend-following',
        version: 1,
        market: perpAssetId(HYPERLIQUID, 'BTC'),
        params: { market: 'BTC', budget: '500', risk: 'medium', sides: 'both' },
        mode,
        createdAt: since,
      })
      .returning({ id: schema.bots.id });
    if (!bot) throw new Error('bot not inserted');
    await tx.insert(schema.botEquity).values({ tenantId: tenant, botId: bot.id, at: since, equity: '507.25' });
    if (trade) {
      await tx.insert(schema.botTrades).values({
        tenantId: tenant,
        botId: bot.id,
        side: 'long',
        openedAt: since,
        closedAt: new Date(),
        size: '0.01',
        entryPrice: '100000',
        exitPrice: '101000',
        gross: '10',
        fees: '2',
        funding: '0.75',
        net: '7.25',
        reason: 'exit',
        phase: 'bull',
      });
    }
    return bot.id;
  });
}

/** The strategies a workspace sees in its Bots tab. */
async function catalogOf(client: TestClient, workspace: string): Promise<StrategyCatalogResponse['strategies']> {
  const response = await client.get(`/api/tenants/${workspace}/agents/strategies`);
  expectStatus(response, 200);
  return (response.body as StrategyCatalogResponse).strategies;
}

const STRATEGIES = '/api/operator/strategies';
const TREND = `${STRATEGIES}/trend-following/1`;

async function trend(): Promise<OperatorStrategy> {
  const response = await alice.client.get(STRATEGIES);
  expectStatus(response, 200);
  const found = (response.body as OperatorStrategiesResponse).strategies.find((s) => s.id === 'trend-following');
  if (!found) throw new Error('no trend following');
  return found;
}

/** The memory of a bot after a month of hourly candles going up and down around 100000. */
function followedStrategy(): StrategyState {
  const compiled = catalogStrategy('support-resistance', 1);
  const bot = bindStrategy(compiled, {
    params: parseBotParams(compiled.definition, { market: 'BTC', budget: '1000' }),
    instrument: {
      venue: HYPERLIQUID,
      market: perpAssetId(HYPERLIQUID, 'BTC'),
      symbol: 'BTC',
      venueRef: '0',
      kind: 'perp',
      lot: lotOfDecimals(5),
      price: hyperliquidPriceRule('perp', 5),
      minNotional: decimal('10'),
      maxLeverage: 40,
    },
    bot: null,
  });
  const from = Date.UTC(2026, 10, 1);
  const zero = decimal('0');
  const flat = {
    equity: decimal('1000'),
    available: decimal('1000'),
    position: zero,
    resultToday: zero,
    resultTotal: zero,
  };
  let state = bot.init();
  for (let i = 0; i < 720; i += 1) {
    const close = 100_000 + 2000 * Math.sin(i / 15);
    const bar = { time: from + i * 3_600_000, open: close, high: close + 50, low: close - 50, close, volume: 1 };
    state = bot.step(state, {
      kind: 'bar',
      bar,
      regimes: { market: null, btc: null },
      btcSwings: null,
      account: flat,
    }).state;
  }
  return state;
}

beforeAll(async () => {
  t = await startApp({}, { signer, venueGateway: venue, engineWaker: waker });
  alice = await setupAccount(t.app, 'Alice bots');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob bots')).client;
  bobTenant = (await bob.me()).tenants.find((w) => w.id !== tenant)?.id ?? '';
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`/api/tenants/${tenant}/agents/activate`, { noticeVersion: 1 }), 200);
  wallet = await newWallet('Bots');
});

async function newWallet(name: string): Promise<ManagedWalletView> {
  const agents = `/api/tenants/${tenant}/agents`;
  const created = (await alice.client.post(`${agents}/wallets`, { name, goal: 'trading' }))
    .body as CreatedManagedWalletResponse;
  const words = created.phrase.split(' ');
  const confirmed = await alice.client.post(`${agents}/wallets/${created.wallet.id}/confirm`, {
    answers: created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' })),
  });
  expectStatus(confirmed, 200);
  return confirmed.body as ManagedWalletView;
}

afterAll(async () => {
  await t.close();
});

describe('bots in paper (Agents 4-6)', () => {
  it('lists the draft strategies and the free wallets in the platform’s own workspace', async () => {
    const response = await alice.client.get(bots());
    expectStatus(response, 200);
    const body = response.body as BotsResponse;
    expect(body.strategies.map((s) => `${s.id} v${String(s.version)}`)).toEqual([
      'trend-following v1',
      'breakout v1',
      'support-resistance v1',
    ]);
    expect(body.wallets).toEqual([
      { id: wallet.id, name: 'Bots', free: { paper: true, live: true }, venues: ['hyperliquid', 'pacifica'] },
    ]);
    expect(body.venues).toEqual([
      { slug: 'hyperliquid', modes: ['paper', 'live'] },
      { slug: 'pacifica', modes: ['paper'] },
    ]);
    expect(body.bots).toEqual([]);
    // No daily candles stored yet.
    expect(body.btcSwings).toBeNull();
  });

  it('does not start the strategies for a calm Bitcoin before their backtests', async () => {
    const early = await start({ strategy: 'breakout-calm' });
    expectStatus(early, 403);
    expect(errorCode(early)).toBe('FORBIDDEN');
  });

  it('knows from the stored daily candles whether Bitcoin is calm, and since when', async () => {
    const DAY = 86_400_000;
    const now = new Date(Date.UTC(2026, 11, 20, 15));
    const today = Date.UTC(2026, 11, 20);
    // Small moves for 500 days, large ones in the last ten.
    const days = Array.from({ length: 500 }, (_, i) => {
      const close = String(1000 + (i % 2) * (i < 490 ? 10 - i / 1000 : 200));
      return { start: new Date(today - (500 - i) * DAY), open: close, high: close, low: close, close, volume: '1' };
    });
    const read = () => new BtcSwingsReader(t.database.db).now(now);
    const store = (from: number, to: number) =>
      recordMarketCandles(
        t.database.db,
        { market: perpAssetId(HYPERLIQUID, 'BTC'), interval: '1d', source: 'hyperliquid' },
        days.slice(from, to),
      );
    await store(0, 390);
    expect(await read()).toBeNull();
    await store(390, 500);
    const swings = await read();
    expect(swings).toMatchObject({ state: 'agitated' });
    expect(swings?.ratio).toBeGreaterThan(5);
    const agitatedFor = (today - Date.parse(swings?.since ?? '')) / DAY;
    expect(agitatedFor).toBeGreaterThanOrEqual(0);
    expect(agitatedFor).toBeLessThan(10);
    const known = new BtcSwingsReader(t.database.db);
    expect(await known.now(now)).toEqual(await known.now(new Date(now.getTime() + 60_000)));
  });

  it('starts paper bots side by side on a wallet and wakes the engine', async () => {
    const response = await start();
    expectStatus(response, 200);
    const bot = response.body as BotView;
    expect(bot).toMatchObject({
      walletId: wallet.id,
      walletName: 'Bots',
      // The venue of a page that does not ask for one.
      venue: 'hyperliquid',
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

    const second = await start({ strategy: 'breakout', market: 'ETH' });
    expectStatus(second, 200);
    const other = second.body as BotView;
    const overview = (await alice.client.get(bots())).body as BotsResponse;
    // Paper bots move no funds: the wallet still has room for more of them, and for a live one.
    expect(overview.wallets[0]?.free).toEqual({ paper: true, live: true });
    expect(overview.bots.map((b) => b.id)).toEqual([other.id, bot.id]);
    expectStatus(await alice.client.post(`${bots()}/${other.id}/stop`, {}), 200);
  });

  it('refuses paper bots past the cap of a wallet, and a paper-only draft with real money', async () => {
    const crowded = await newWallet('Crowded');
    const started: string[] = [];
    for (let i = 0; i < MAX_PAPER_BOTS; i += 1) {
      const response = await start({ walletId: crowded.id });
      expectStatus(response, 200);
      started.push((response.body as BotView).id);
    }
    const past = await start({ walletId: crowded.id });
    expectStatus(past, 409);
    expect(errorCode(past)).toBe('BOT_EXISTS');
    const overview = (await alice.client.get(bots())).body as BotsResponse;
    expect(overview.wallets.find((w) => w.id === crowded.id)?.free).toEqual({ paper: false, live: true });
    for (const id of started) expectStatus(await alice.client.post(`${bots()}/${id}/stop`, {}), 200);

    const breakout = overview.strategies.find((s) => s.id === 'breakout');
    expect(breakout).toMatchObject({ paperOnly: true, stage: 'paper', modes: ['paper'] });
    expect(errorCode(await start({ strategy: 'breakout', mode: 'live' }))).toBe('FORBIDDEN');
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
      // The trailing stop, 3000 behind the best price, is closer than the first one at 97000.
      position: { side: 'long', size: '0.01', entryPrice: '100000', leverage: 3, stop: '98000', stopFollows: true },
      timeframe: '4h',
      price: '100000',
      // The memory written above is not one the strategy can read: the bot shows without a plan.
      plan: null,
    });
    expect(detail.curve.map((p) => p.equity)).toEqual(['1000', '1012.5']);
    expect(detail.trades).toEqual([
      expect.objectContaining({ side: 'short', net: '9.2', reason: 'exit', phase: 'bear', funding: '-0.1' }),
    ]);
    expect(detail.events.map((e) => e.kind)).toEqual(['opened', 'started']);
    expect(detail.events[1]?.message).toContain('Started in paper: Trend following v1 on BTC');
  });

  it('tells the result of the day (UTC) apart from the whole', async () => {
    const { id } = (await start()).body as BotView;
    const today = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const point = (at: Date, equity: string) => ({ tenantId: tenant, botId: id, at, equity });
    const view = async (): Promise<BotView> =>
      ((await alice.client.get(`${bots()}/${id}`)).body as BotDetailResponse).bot;
    const write = (...points: ReturnType<typeof point>[]) =>
      withTenant(t.database.db, { tenantId: tenant }, (tx) => tx.insert(schema.botEquity).values(points));
    expect(await view()).toMatchObject({ result: null, today: null });
    await write(point(new Date(), '990'));
    // Started today: the day counts from its budget.
    expect(await view()).toMatchObject({ result: '-10', today: '-10' });
    await write(point(new Date(today - 3_600_000), '1020'), point(new Date(today), '1025'));
    expect(await view()).toMatchObject({ result: '-10', today: '-35' });
    expectStatus(await alice.client.post(`${bots()}/${id}/stop`, {}), 200);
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

  it('shows the prices the bot waits for and its candles, and goes without them when the venue is down', async () => {
    const { id } = (await start({ strategy: 'support-resistance', sides: 'long' })).body as BotView;
    const strategy = followedStrategy();
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.insert(schema.botState).values({ botId: id, tenantId: tenant, state: { strategy, closed: [] } }),
    );
    const expected = strategyPlan(catalogStrategy('support-resistance', 1), strategy, 100_000);
    const view = async (): Promise<BotView> =>
      ((await alice.client.get(`${bots()}/${id}`)).body as BotDetailResponse).bot;
    const { plan, price, timeframe } = await view();
    expect({ price, timeframe }).toEqual({ price: '100000', timeframe: '1h' });
    expect(Number(plan?.long?.price)).toBeCloseTo(expected?.long?.price ?? 0, 6);
    expect(Number(plan?.long?.price)).toBeGreaterThan(100_000);
    // It was started long only: it waits for no short.
    expect(plan?.short).toBeNull();

    const chart = await alice.client.get(`${bots()}/${id}/chart`);
    expectStatus(chart, 200);
    expect(chart.body).toMatchObject({ timeframe: '1h', candles: [{ close: '100000' }, { close: '100800' }] });
    const asked = venue.candleReads.at(-1);
    expect(asked).toMatchObject({ market: 'venue:hyperliquid/perp:BTC', interval: '1h' });
    expect((asked?.to ?? 0) - (asked?.from ?? 0)).toBe(120 * 3_600_000);
    expect(errorCode(await bob.get(`${bots()}/${id}/chart`))).toBe('NOT_FOUND');
    expectStatus(await alice.client.post(`${bots()}/${id}/stop`, {}), 200);
    expect((await view()).plan).toBeNull();
  });

  it('starts a paper bot on Pacifica, which decides on Hyperliquid’s candles', async () => {
    const response = await start({ venue: 'pacifica', strategy: 'support-resistance', market: 'SOL' });
    expectStatus(response, 200);
    const { id } = response.body as BotView;
    const { bot, events } = (await alice.client.get(`${bots()}/${id}`)).body as BotDetailResponse;
    expect(bot).toMatchObject({ venue: 'pacifica', mode: 'paper', price: '100', params: { market: 'SOL' } });
    expect(events[0]?.message).toContain('Breakout, nearest level v1 on SOL (Pacifica)');
    expectStatus(await alice.client.get(`${bots()}/${id}/chart`), 200);
    expect(venue.candleReads.at(-1)).toMatchObject({ market: 'venue:hyperliquid/perp:SOL' });
    const overview = (await alice.client.get(bots())).body as BotsResponse;
    expect(overview.bots.find((b) => b.id === id)).toMatchObject({ venue: 'pacifica', price: '100' });
    expectStatus(await alice.client.post(`${bots()}/${id}/stop`, {}), 200);
  });

  it('refuses on Pacifica real funds, a coin it does not list and one it only closes', async () => {
    const refusal = async (body: Record<string, unknown>): Promise<string> => {
      const response = await start({ venue: 'pacifica', strategy: 'support-resistance', ...body });
      expect(errorCode(response)).toBe('BOT_STATE');
      return (response.body as { error: { message: string } }).error.message;
    };
    expect(await refusal({ market: 'SOL', mode: 'live' })).toBe('Bots on Pacifica run only in paper for now');
    expect(await refusal({ market: 'ETH' })).toBe('Pacifica does not list ETH');
    const { listed } = venue;
    venue.listed = listed.map((m) =>
      m.asset === 'venue:pacifica/perp:SOL' ? { ...m, closeOnly: 'Too little is traded' } : m,
    );
    // The markets are read again after five seconds.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6000 });
    try {
      expect(await refusal({ market: 'SOL' })).toBe('Too little is traded');
    } finally {
      vi.useRealTimers();
      venue.listed = listed;
    }
  });

  it('refuses parameters the strategy does not expose', async () => {
    const response = await alice.client.post(bots(), { ...START, walletId: wallet.id, market: 'DOGE' });
    expect(errorCode(response)).toBe('INVALID_BOT_PARAMS');
  });

  it('keeps draft strategies to the platform’s own workspaces, and bots to their workspace', async () => {
    expect(errorCode(await bob.get(bots()))).toBe('NOT_FOUND');
    const own = (await bob.get(bots(bobTenant))).body as BotsResponse;
    expect(own.strategies).toEqual([]);
    expect(await catalogOf(bob, bobTenant)).toEqual([]);
    expect(own.bots).toEqual([]);
    const [bot] = ((await alice.client.get(bots())).body as BotsResponse).bots;
    expect(errorCode(await bob.post(`${bots()}/${bot?.id ?? ''}/stop`, {}))).toBe('NOT_FOUND');
  });
});

describe('a strategy from paper to live (Agents 4-8)', () => {
  it('shows the operator each version with its stage and results, and nobody else', async () => {
    const response = await alice.client.get(STRATEGIES);
    expectStatus(response, 200);
    const { strategies } = response.body as OperatorStrategiesResponse;
    expect(strategies.map((s) => [s.id, s.stage, s.modes, s.changed])).toEqual([
      ['trend-following', 'paper', ['paper'], false],
      ['breakout', 'paper', ['paper'], false],
      ['breakout-calm', 'draft', [], false],
      ['support-resistance', 'paper', ['paper'], false],
      ['support-resistance-calm', 'draft', [], false],
    ]);
    // Twenty paper bots and one more were stopped above; one closed a trade.
    expect(strategies[0]?.results.paper).toMatchObject({ trades: 1, wins: 1 });
    expect(strategies[0]?.results.paper.bots).toBeGreaterThan(MAX_PAPER_BOTS);
    expect(strategies[0]?.results.live).toMatchObject({ bots: 0, budget: '0', result: '0' });
    expect(strategies[1]?.next).toMatchObject({ to: 'live', missing: [expect.stringContaining('paper only')] });

    for (const refused of [
      await bob.get(STRATEGIES),
      await bob.post(`${TREND}/advance`, { to: 'live' }),
      await bob.post(`${TREND}/retire`, {}),
      await bob.post(`${TREND}/results`, {}),
    ]) {
      expect(errorCode(refused)).toBe('NOT_FOUND');
    }
  });

  it('goes live only after a paper bot ran for 7 days, and only one stage on', async () => {
    const early = await alice.client.post(`${TREND}/advance`, { to: 'live' });
    expectStatus(early, 409);
    expect(errorCode(early)).toBe('STRATEGY_STAGE');
    expect(errorCode(await start({ mode: 'live' }))).toBe('FORBIDDEN');

    await oldBot('paper', 8, false);
    expect((await trend()).next).toEqual({ to: 'live', missing: [], warnings: [] });
    expect(errorCode(await alice.client.post(`${TREND}/advance`, { to: 'published' }))).toBe('STRATEGY_STAGE');
    const moved = await alice.client.post(`${TREND}/advance`, { to: 'live' });
    expectStatus(moved, 200);
    expect(moved.body).toMatchObject({
      stage: 'live',
      modes: ['paper', 'live'],
      savedAt: expect.any(String) as string,
    });
    expect(await auditActions()).toContain('agents.strategy-stage');
    expect(errorCode(await alice.client.post(`${STRATEGIES}/nope/1/advance`, { to: 'live' }))).toBe('NOT_FOUND');
  });
});

describe('live bots (Agents 4-7)', () => {
  let live: ManagedWalletView;
  const BTC = 'venue:hyperliquid/perp:BTC';
  const hyperliquid = (): string => `/api/tenants/${tenant}/agents/wallets/${live.id}/venues/hyperliquid`;
  const startLive = (body: Record<string, unknown> = {}, client: TestClient = alice.client) =>
    client.post(bots(), { ...START, walletId: live.id, mode: 'live', ...body });

  async function botMandates(botId: string) {
    return withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx.select().from(schema.tradeMandates).where(eq(schema.tradeMandates.botId, botId)),
    );
  }

  const chatId = '5550047';

  /** The bot alerts waiting for Alice's Telegram chat. */
  async function botAlerts(): Promise<string[]> {
    const due = await dueAlerts(t.database.db, 100);
    return due
      .filter((a) => a.chatId === chatId && a.kind === 'agents.bot')
      .map((a) => (a.data as { stage: string }).stage);
  }

  async function liveBot(): Promise<BotView> {
    const found = ((await alice.client.get(bots())).body as BotsResponse).bots.find(
      (b) => b.walletId === live.id && b.status !== 'stopped',
    );
    if (!found) throw new Error('no live bot');
    return found;
  }

  beforeAll(async () => {
    const aliceId = alice.me.user.id;
    await withUser(t.database.db, aliceId, (tx) =>
      createTelegramLinkCode(tx, aliceId, 'alice-bots-link-code', new Date(Date.now() + 60_000)),
    );
    expect(await linkTelegramChat(t.database.db, 'alice-bots-link-code', chatId, undefined)).toBe(aliceId);
    live = await newWallet('Live');
    venue.positions = [];
    venue.equity = '800';
    venue.spotQuote = '400';
  });

  it('starts only with a fresh passkey, trading enabled, flat on the market and the budget held', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await startLive({}, later))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await startLive())).toBe('TRADING_NOT_ENABLED');
    expectStatus(await alice.client.post(`${hyperliquid()}/trading`, {}), 200);
    venue.positions = [
      {
        asset: BTC,
        side: 'long',
        size: '0.002',
        entryPrice: '95000',
        value: '190',
        unrealizedPnl: '0',
        leverage: '3',
        liquidationPrice: null,
      },
    ];
    const held = await startLive();
    expect(errorCode(held)).toBe('BOT_STATE');
    expect((held.body as { error: { message: string } }).error.message).toContain('holds a position on BTC');
    venue.positions = [];
    const poor = await startLive({ budget: '1500' });
    expect(errorCode(poor)).toBe('BOT_STATE');
    expect((poor.body as { error: { message: string } }).error.message).toContain('1200 USDC');
  });

  it('starts live with its mandate around the price now, its log line and an alert', async () => {
    const response = await startLive();
    expectStatus(response, 200);
    const bot = response.body as BotView;
    expect(bot).toMatchObject({ mode: 'live', status: 'running', closeOnStop: false, position: null });
    expect(bot.mandate).toMatchObject({
      maxBuyPrice: '150000',
      minSellPrice: '50000',
      maxOrderNotional: '3000',
      maxTotalNotional: '90000',
      leverage: 3,
    });
    const days = (Date.parse(bot.mandate?.expiresAt ?? '') - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    const [mandate, ...others] = await botMandates(bot.id);
    expect(others).toEqual([]);
    expect(mandate).toMatchObject({ walletId: live.id, sides: ['buy', 'sell'], maxLeverage: 3, revokedAt: null });
    const detail = (await alice.client.get(`${bots()}/${bot.id}`)).body as BotDetailResponse;
    expect(detail.events[0]?.message).toContain('Started live: Trend following v1 on BTC');
    expect(await botAlerts()).toEqual(['started']);
    expect(waker.woken).toContainEqual({ tenantId: tenant, walletId: live.id });
  });

  it('shows its orders and the nearest stop of its position', async () => {
    const bot = await liveBot();
    const order = (over: Partial<typeof schema.tradeOrders.$inferInsert>) => ({
      id: randomUUID(),
      tenantId: tenant,
      walletId: live.id,
      venue: 'hyperliquid',
      network: 'mainnet',
      market: BTC,
      side: 'sell',
      size: '0.002',
      orderType: { kind: 'trigger', trigger: 'stop', triggerPrice: '97000', worstPrice: '92000' },
      reduceOnly: true,
      execution: 'native',
      status: 'open',
      origin: 'bot',
      botId: bot.id,
      ...over,
    });
    const stopAt = (triggerPrice: string) => ({ kind: 'trigger', trigger: 'stop', triggerPrice, worstPrice: '1' });
    const trailing = { kind: 'trailing', distance: { unit: 'price', value: '3000' }, activationPrice: null };
    const trailingId = randomUUID();
    const position = async () =>
      ((await alice.client.get(`${bots()}/${bot.id}`)).body as BotDetailResponse).bot.position;
    await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      await tx.insert(schema.tradePositions).values({
        tenantId: tenant,
        walletId: live.id,
        venue: 'hyperliquid',
        network: 'mainnet',
        market: BTC,
        size: '0.002',
        entryPrice: '99000',
        leverage: 3,
      });
      await tx.insert(schema.tradeOrders).values([
        order({ createdAt: new Date(Date.now() - 2000) }),
        order({ orderType: stopAt('98000'), createdAt: new Date(Date.now() - 1000) }),
        order({ orderType: stopAt('98500'), status: 'cancelled' }),
        // The user's own, not the bot's.
        order({ orderType: stopAt('98900'), origin: 'user', botId: null }),
      ]);
    });
    const detail = (await alice.client.get(`${bots()}/${bot.id}`)).body as BotDetailResponse;
    expect(detail.bot.position).toMatchObject({ side: 'long', entryPrice: '99000', stop: '98000', stopFollows: false });
    expect(detail.orders.map((o) => [o.triggerPrice, o.status, o.origin])).toEqual([
      ['98500', 'cancelled', 'bot'],
      ['98000', 'open', 'bot'],
      ['97000', 'open', 'bot'],
    ]);
    // The trailing exit's own stop is on the venue, closer than the others: it is the one that follows the price.
    await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      await tx
        .insert(schema.tradeOrders)
        .values(order({ id: trailingId, orderType: trailing, execution: 'synthetic', createdAt: new Date() }));
      await tx.insert(schema.tradeOrders).values(order({ orderType: stopAt('98200'), managedBy: trailingId }));
    });
    expect(await position()).toMatchObject({ stop: '98200', stopFollows: true });
    await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      await tx.delete(schema.tradePositions).where(eq(schema.tradePositions.walletId, live.id));
      await tx.update(schema.tradeOrders).set({ status: 'cancelled' }).where(eq(schema.tradeOrders.walletId, live.id));
    });
  });

  it('refuses manual orders on its wallet; a close of its market pauses it', async () => {
    const order = { market: BTC, side: 'buy', size: '0.001', type: 'market', leverage: 3 };
    const refused = await alice.client.post(`${hyperliquid()}/orders`, order);
    expect(errorCode(refused)).toBe('BOT_ACTIVE');
    venue.positions = [
      {
        asset: BTC,
        side: 'long',
        size: '0.002',
        entryPrice: '95000',
        value: '190',
        unrealizedPnl: '0',
        leverage: '3',
        liquidationPrice: null,
      },
    ];
    expectStatus(await alice.client.post(`${hyperliquid()}/positions/close`, { market: BTC }), 201);
    venue.positions = [];
    const bot = await liveBot();
    expect(bot.status).toBe('paused');
    expect(bot.reason).toContain('closed or protected by hand');
    // Paused, it still owns the wallet.
    expect(errorCode(await alice.client.post(`${hyperliquid()}/orders`, order))).toBe('BOT_ACTIVE');
  });

  it('resumes with the passkey and a new mandate, the old one revoked', async () => {
    const bot = await liveBot();
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${bots()}/${bot.id}/resume`, {}))).toBe('REAUTH_REQUIRED');
    venue.listed = venue.listed.map((m) => (m.symbol === 'BTC' ? { ...m, mark: '110000' } : m));
    const resumed = await alice.client.post(`${bots()}/${bot.id}/resume`, {});
    expectStatus(resumed, 200);
    expect(resumed.body).toMatchObject({ status: 'running', reason: null, mandate: { maxBuyPrice: '165000' } });
    const mandates = await botMandates(bot.id);
    expect(mandates).toHaveLength(2);
    expect(mandates.filter((m) => m.revokedAt === null)).toHaveLength(1);
    expect(await botAlerts()).toEqual(expect.arrayContaining(['started', 'resumed']));
  });

  it('pauses without a passkey, renews its mandate with one, and a flatten pauses it', async () => {
    const bot = await liveBot();
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expectStatus(await later.post(`${bots()}/${bot.id}/pause`, {}), 200);
    expect(errorCode(await later.post(`${bots()}/${bot.id}/renew`, {}))).toBe('REAUTH_REQUIRED');
    expectStatus(await alice.client.post(`${bots()}/${bot.id}/renew`, {}), 200);
    expect(await botMandates(bot.id)).toHaveLength(3);
    expectStatus(await alice.client.post(`${bots()}/${bot.id}/resume`, {}), 200);

    expectStatus(await later.post(`${hyperliquid()}/flatten`, {}), 201);
    const flattened = await liveBot();
    expect(flattened.status).toBe('paused');
    expect(flattened.reason).toContain('flattened');
    // The engine ends the flatten.
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .update(schema.tradeFlattens)
        .set({ status: 'done', finishedAt: new Date() })
        .where(eq(schema.tradeFlattens.walletId, live.id)),
    );
  });

  it("stops with the kill switch's choice, revoking its mandate; a paper bot has no mandate to renew", async () => {
    const bot = await liveBot();
    const stopped = await alice.client.post(`${bots()}/${bot.id}/stop`, { closePosition: true });
    expectStatus(stopped, 200);
    expect(stopped.body).toMatchObject({
      status: 'stopped',
      closeOnStop: true,
      mandate: null,
      reason: 'Stopped by the user: its position is closed at the market',
    });
    const open = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .select()
        .from(schema.tradeMandates)
        .where(and(eq(schema.tradeMandates.botId, bot.id), isNull(schema.tradeMandates.revokedAt))),
    );
    expect(open).toEqual([]);
    expect(errorCode(await alice.client.post(`${bots()}/${bot.id}/resume`, {}))).toBe('BOT_STATE');
    expect(await auditActions()).toEqual(
      expect.arrayContaining(['agents.bot-paused', 'agents.bot-resumed', 'agents.bot-renewed', 'agents.bot-stopped']),
    );
    const paper = ((await alice.client.get(bots())).body as BotsResponse).bots.find(
      (b) => b.mode === 'paper' && b.status === 'running',
    );
    expect(errorCode(await alice.client.post(`${bots()}/${paper?.id ?? ''}/renew`, {}))).toBe('BOT_STATE');
    // With the bot stopped, the wallet takes manual orders again.
    expectStatus(
      await alice.client.post(`${hyperliquid()}/orders`, {
        market: BTC,
        side: 'buy',
        size: '0.001',
        type: 'market',
        leverage: 3,
      }),
      201,
    );
  });
});

describe('deleting a wallet with bots', () => {
  const walletPath = (id: string): string => `/api/tenants/${tenant}/agents/wallets/${id}`;

  it('is refused while a bot runs or is paused, and goes through once it is stopped', async () => {
    const own = await newWallet('Paper trials');
    const { id } = (await start({ walletId: own.id })).body as BotView;
    const refused = await alice.client.delete(walletPath(own.id));
    expectStatus(refused, 409);
    expect(refused.body).toEqual({
      error: { code: 'BOT_ACTIVE', message: 'Bots are active on this wallet: stop its bots first' },
    });
    expectStatus(await alice.client.post(`${bots()}/${id}/pause`, {}), 200);
    expect(errorCode(await alice.client.delete(walletPath(own.id)))).toBe('BOT_ACTIVE');
    expectStatus(await alice.client.get(`${bots()}/${id}`), 200);

    expectStatus(await alice.client.post(`${bots()}/${id}/stop`, {}), 200);
    expect((await alice.client.delete(walletPath(own.id))).status).toBeLessThan(300);
  });

  it('waits for the engine to finish stopping a live bot', async () => {
    const id = await oldBot('live', 1, false);
    const own = await withTenant(t.database.db, { tenantId: tenant }, async (tx) => {
      const [row] = await tx
        .update(schema.bots)
        .set({ status: 'stopped', stoppedAt: new Date() })
        .where(eq(schema.bots.id, id))
        .returning({ walletId: schema.bots.walletId });
      await tx.insert(schema.botState).values({ botId: id, tenantId: tenant, state: { finished: false } });
      return row?.walletId ?? '';
    });
    const refused = await alice.client.delete(walletPath(own));
    expect(refused.body).toMatchObject({
      error: { code: 'BOT_ACTIVE', message: expect.stringContaining('still closing') as string },
    });
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .update(schema.botState)
        .set({ state: { finished: true } })
        .where(eq(schema.botState.botId, id)),
    );
    expect((await alice.client.delete(walletPath(own))).status).toBeLessThan(300);
  });
});

describe('a strategy published and retired (Agents 4-8)', () => {
  it('publishes with the passkey after 7 days live and a closed trade, for every workspace', async () => {
    expect((await trend()).next?.missing).toEqual([
      expect.stringContaining('live bots must run for 7 days') as string,
      'A live bot must close at least one trade',
    ]);
    await oldBot('live', 9, true);
    const { next, results } = await trend();
    expect(next).toMatchObject({ to: 'published', missing: [] });
    expect(results.live).toMatchObject({ bots: 2, active: 1, trades: 1, wins: 1, result: '7.25' });

    expect(((await bob.get(bots(bobTenant))).body as BotsResponse).strategies).toEqual([]);
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${TREND}/advance`, { to: 'published' }))).toBe('REAUTH_REQUIRED');
    expectStatus(await alice.client.post(`${TREND}/advance`, { to: 'published' }), 200);
    const offered = ((await bob.get(bots(bobTenant))).body as BotsResponse).strategies;
    expect(offered.map((s) => [s.id, s.stage, s.modes])).toEqual([['trend-following', 'published', ['paper', 'live']]]);
  });

  it('shows every workspace its results as shares, never the operator’s amounts', async () => {
    const catalog = await catalogOf(bob, bobTenant);
    expect(catalog.map((s) => s.id)).toEqual(['trend-following']);
    const { live, paper } = catalog[0]?.results ?? {};
    expect(live).toMatchObject({ days: 9, trades: 1, wins: 1 });
    expect(live?.curve.at(0)?.value).toBe(0);
    expect(live?.curve.at(-1)?.value).toBe(live?.totalReturn);
    expect(paper?.curve.length).toBeGreaterThan(1);
    expect(JSON.stringify(catalog[0]?.results)).not.toMatch(/budget|equity|"result"|"bots"|wallet/);
    expect(errorCode(await bob.get(`/api/tenants/${tenant}/agents/strategies`))).toBe('NOT_FOUND');
    // The platform's own workspace also sees those on trial.
    expect((await catalogOf(alice.client, tenant)).map((s) => [s.id, s.stage])).toEqual([
      ['trend-following', 'published'],
      ['breakout', 'paper'],
      ['support-resistance', 'paper'],
    ]);
  });

  it('retires it without a passkey: no new bot, those that run go on and can be paused and resumed', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const saved = await later.post(`${TREND}/results`, {});
    expectStatus(saved, 200);
    const retired = await later.post(`${TREND}/retire`, {});
    expectStatus(retired, 200);
    expect(retired.body).toMatchObject({ stage: 'retired', modes: [], next: null });
    expectStatus(await later.post(`${TREND}/retire`, {}), 200);
    expect(errorCode(await alice.client.post(`${TREND}/advance`, { to: 'published' }))).toBe('STRATEGY_STAGE');

    expect(errorCode(await start())).toBe('FORBIDDEN');
    const overview = (await alice.client.get(bots())).body as BotsResponse;
    expect(overview.strategies.map((s) => s.id)).toEqual(['breakout', 'support-resistance']);
    const going = overview.bots.find((b) => b.strategy === 'trend-following' && b.mode === 'paper' && b.retired);
    if (!going) throw new Error('no bot on the retired version');
    expect(going).toMatchObject({ status: 'running', newerVersion: null });
    expectStatus(await later.post(`${bots()}/${going.id}/pause`, {}), 200);
    const resumed = await later.post(`${bots()}/${going.id}/resume`, {});
    expect(resumed.body).toMatchObject({ status: 'running', retired: true });
  });
});
