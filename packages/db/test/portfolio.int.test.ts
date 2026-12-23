import { eq, sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import {
  listWalletRefs,
  poolsDueForLinks,
  recordPrices,
  replaceIncentiveCampaigns,
  replaceProtocols,
  replaceYieldPools,
  savePoolLinks,
  upsertAssets,
  addMarketMetrics,
  recordMarketMetrics,
  upsertPriceCandles,
} from '../src/reference-data.ts';
import { marketSumsBetween, recordMarketSignals, signalObservations } from '../src/market.ts';
import {
  assets,
  balanceSnapshotRuns,
  incentiveCampaigns,
  latestPrices,
  marketMetrics,
  poolLinks,
  priceCandles,
  prices,
  walletChains,
  wallets,
  protocols,
  yieldPools,
} from '../src/schema/index.ts';
import {
  addWallet,
  appDatabase,
  createWorkspace,
  expectDbRefusal,
  ownerClient,
  randomAddress,
  type Workspace,
} from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const ARBITRUM = 'eip155:42161';
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;

let handle: DatabaseHandle;
let owner: pg.Client;
let alice: Workspace;
let bob: Workspace;
let aliceWallet: string;
let bobWallet: string;

beforeAll(async () => {
  handle = appDatabase();
  owner = await ownerClient();
  alice = await createWorkspace(handle.db, 'Alice portfolio');
  bob = await createWorkspace(handle.db, 'Bob portfolio');
  aliceWallet = await addWallet(handle.db, alice, randomAddress());
  bobWallet = await addWallet(handle.db, bob, randomAddress());
});

afterAll(async () => {
  await handle.close();
  await owner.end();
});

describe('wallets per chain family (ADR 0008)', () => {
  it('rejects the same address twice in the same family of a tenant', async () => {
    const address = randomAddress();
    await addWallet(handle.db, alice, address);
    await expectDbRefusal(addWallet(handle.db, alice, address), /wallets_tenant_address_unique/);
  });

  it('converts old CAIP-10 account ids into family and address', async () => {
    const { rows } = await owner.query<{ namespace: string; address: string }>(
      `SELECT split_part($1, ':', 1) AS namespace, regexp_replace($1, '^.*:', '') AS address`,
      ['eip155:42161:0xabc0000000000000000000000000000000000def'],
    );
    expect(rows[0]).toEqual({ namespace: 'eip155', address: '0xabc0000000000000000000000000000000000def' });
  });

  it('keeps the active chains and the snapshot runs of each tenant apart', async () => {
    await withTenant(handle.db, alice, async (tx) => {
      await tx
        .insert(walletChains)
        .values({ tenantId: alice.tenantId, walletId: aliceWallet, chainId: ARBITRUM, source: 'test' });
      await tx.insert(balanceSnapshotRuns).values({
        tenantId: alice.tenantId,
        walletId: aliceWallet,
        ts: new Date(),
        covered: [ARBITRUM],
        failed: [{ chainId: 'eip155:1', reason: 'test' }],
        sources: { [ARBITRUM]: 'test' },
      });
    });
    const bobView = await withTenant(handle.db, bob, async (tx) => ({
      chains: await tx.select().from(walletChains),
      runs: await tx.select().from(balanceSnapshotRuns),
    }));
    expect(bobView).toEqual({ chains: [], runs: [] });
    const write = withTenant(handle.db, bob, (tx) =>
      tx
        .insert(walletChains)
        .values({ tenantId: alice.tenantId, walletId: aliceWallet, chainId: 'eip155:1', source: 'x' }),
    );
    await expectDbRefusal(write, /row-level security/);
  });
});

describe('reference data (assets, prices)', () => {
  it('the application role cannot write global tables directly', async () => {
    await expectDbRefusal(
      handle.db.insert(assets).values({ id: USDC, chainId: ARBITRUM, source: 'x' }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await expectDbRefusal(
      handle.db.insert(prices).values({ assetId: USDC, ts: new Date(), usd: '1', source: 'x' }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('merges asset metadata without erasing known values or changing decimals', async () => {
    await upsertAssets(handle.db, [
      { id: USDC, chainId: ARBITRUM, symbol: 'USDC', decimals: 6, source: 'alchemy-portfolio' },
    ]);
    await upsertAssets(handle.db, [
      {
        id: USDC,
        chainId: ARBITRUM,
        decimals: 18,
        logoUrl: 'https://example.test/usdc.png',
        spam: false,
        source: 'coingecko',
      },
    ]);
    const [row] = await handle.db.select().from(assets).where(eq(assets.id, USDC));
    expect(row).toMatchObject({
      symbol: 'USDC',
      decimals: 6,
      logoUrl: 'https://example.test/usdc.png',
      spam: false,
      source: 'coingecko',
    });
    // A logo fills a gap but never replaces the one already known.
    await upsertAssets(handle.db, [
      { id: USDC, chainId: ARBITRUM, logoUrl: 'https://example.test/generic.webp', source: 'defillama' },
    ]);
    const [after] = await handle.db.select().from(assets).where(eq(assets.id, USDC));
    expect(after?.logoUrl).toBe('https://example.test/usdc.png');
  });

  it('ignores assets whose id does not belong to the declared chain', async () => {
    const written = await upsertAssets(handle.db, [
      { id: `eip155:1/erc20:${randomAddress()}`, chainId: ARBITRUM, source: 'x' },
    ]);
    expect(written).toBe(0);
  });

  it('stores exact prices, keeps the first value for an instant and refuses negative ones', async () => {
    const ts = new Date('2026-11-30T12:00:00Z');
    const tiny = '0.000000000000001234';
    expect(await recordPrices(handle.db, [{ assetId: USDC, ts, usd: tiny, source: 'defillama' }])).toBe(1);
    expect(await recordPrices(handle.db, [{ assetId: USDC, ts, usd: '2', source: 'coingecko' }])).toBe(0);
    expect(await recordPrices(handle.db, [{ assetId: USDC, ts: new Date(), usd: '-1', source: 'x' }])).toBe(0);
    const rows = await handle.db.select().from(prices).where(eq(prices.assetId, USDC));
    expect(rows).toEqual([{ assetId: USDC, ts, usd: tiny, source: 'defillama' }]);
  });

  it('keeps the newest price of each asset, whatever order prices arrive in', async () => {
    const asset = `${ARBITRUM}/erc20:0x00000000000000000000000000000000000000c1`;
    const at = (day: number) => new Date(Date.UTC(2026, 10, day));
    await recordPrices(handle.db, [
      { assetId: asset, ts: at(10), usd: '1', source: 'x' },
      { assetId: asset, ts: at(12), usd: '3', source: 'x' },
    ]);
    // An older price (a backfill) leaves the latest alone; a newer one moves it.
    await recordPrices(handle.db, [{ assetId: asset, ts: at(1), usd: '9', source: 'x' }]);
    const latest = async () => (await handle.db.select().from(latestPrices).where(eq(latestPrices.assetId, asset)))[0];
    expect(await latest()).toEqual({ assetId: asset, ts: at(12), usd: '3', source: 'x' });
    await recordPrices(handle.db, [{ assetId: asset, ts: at(13), usd: '4', source: 'y' }]);
    expect(await latest()).toEqual({ assetId: asset, ts: at(13), usd: '4', source: 'y' });
    await expectDbRefusal(
      handle.db.execute(sql`update latest_prices set usd = 0 where asset_id = ${asset}`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('replaces the yield pools of a source as a whole, read-only for the application role', async () => {
    const pool = (poolId: string, apy: string | null) => ({
      poolId,
      chainId: ARBITRUM,
      project: 'aave-v3',
      symbol: 'USDC',
      underlying: [USDC],
      underlyingSymbols: ['USDC'],
      underlyingPrices: ['0.9998'],
      tvlUsd: '15000000.5',
      apy,
      apyBase: apy,
      apyReward: null,
      apyBorrow: '5.3',
      stablecoin: true,
      ilRisk: false,
      poolMeta: null,
      apyMean30d: '4.1',
      apyDays: 812,
      outlier: false,
      rewardSymbols: ['ARB'],
      url: 'https://defillama.com/yields/pool/a',
    });
    expect(await replaceYieldPools(handle.db, 'test-yields', [pool('a', '4.25'), pool('b', null)])).toBe(2);
    expect(await replaceYieldPools(handle.db, 'test-yields', [pool('a', '4.5')])).toBe(1);
    const rows = await handle.db.select().from(yieldPools).where(eq(yieldPools.source, 'test-yields'));
    expect(rows.map((r) => [r.poolId, r.apy, r.underlying, r.underlyingSymbols, r.underlyingPrices, r.tvlUsd])).toEqual(
      [['a', '4.5', [USDC], ['USDC'], ['0.9998'], '15000000.5']],
    );
    expect(rows.map((r) => [r.apyBorrow, r.apyMean30d, r.apyDays, r.outlier, r.rewardSymbols, r.url])).toEqual([
      ['5.3', '4.1', 812, false, ['ARB'], 'https://defillama.com/yields/pool/a'],
    ]);
    await expectDbRefusal(handle.db.execute(sql`delete from yield_pools`), /permission denied/, INSUFFICIENT_PRIVILEGE);
  });

  it('saves the deposit pages of pools as checked, forgetting unlisted pools; read-only for the app', async () => {
    const pool = (poolId: string, tvlUsd: string) => ({
      poolId,
      chainId: ARBITRUM,
      project: 'aave-v3',
      symbol: 'USDC',
      underlying: [USDC],
      underlyingSymbols: ['USDC'],
      underlyingPrices: ['1'],
      tvlUsd,
      apy: '4',
      apyBase: '4',
      apyReward: null,
      apyBorrow: null,
      stablecoin: true,
      ilRisk: false,
      poolMeta: null,
      apyMean30d: null,
      apyDays: null,
      outlier: false,
      rewardSymbols: [],
      url: null,
    });
    await replaceYieldPools(handle.db, 'test-link-pools', [pool('link-small', '2000000'), pool('link-big', '9000000')]);
    const now = new Date();
    expect(await poolsDueForLinks(handle.db, 'test-link-pools', now, 10)).toEqual(['link-big', 'link-small']);
    expect(await poolsDueForLinks(handle.db, 'test-link-pools', now, 1)).toEqual(['link-big']);

    const links = [
      { poolId: 'link-big', url: 'https://app.aave.com/reserve-overview/?underlyingAsset=0xaf88' },
      { poolId: 'link-small', url: 'javascript:alert(1)' },
      { poolId: 'link-gone', url: 'https://app.aave.com' },
    ];
    expect(await savePoolLinks(handle.db, 'test-links', links)).toBe(3);
    const rows = await handle.db
      .select()
      .from(poolLinks)
      .where(eq(poolLinks.source, 'test-links'))
      .orderBy(poolLinks.poolId);
    expect(rows.map((r) => [r.poolId, r.url])).toEqual([
      ['link-big', 'https://app.aave.com/reserve-overview/?underlyingAsset=0xaf88'],
      ['link-small', null],
    ]);
    // Checked now: due again only once older than the given bound.
    expect(await poolsDueForLinks(handle.db, 'test-link-pools', new Date(now.getTime() - 60_000), 10)).toEqual([]);
    expect(await poolsDueForLinks(handle.db, 'test-link-pools', new Date(Date.now() + 60_000), 10)).toHaveLength(2);
    await expectDbRefusal(handle.db.execute(sql`delete from pool_links`), /permission denied/, INSUFFICIENT_PRIVILEGE);
  });

  it('writes chart candles, replacing the open one, refusing impossible ones; read-only for the app', async () => {
    const asset = 'eip155:1/slip44:60';
    const candle = (hour: number, close: string, low = '1') => ({
      assetId: asset,
      interval: '1h' as const,
      start: new Date(Date.UTC(2026, 11, 2, hour)),
      open: '2',
      high: '4',
      low,
      close,
    });
    expect(await upsertPriceCandles(handle.db, 'test-candles', [candle(0, '3'), candle(1, '2.5')])).toBe(2);
    // The newest candle was still open: it is replaced. A low above the open is not a candle.
    expect(await upsertPriceCandles(handle.db, 'test-candles', [candle(1, '3.5'), candle(2, '3', '2.5')])).toBe(1);
    const rows = await handle.db
      .select()
      .from(priceCandles)
      .where(eq(priceCandles.assetId, asset))
      .orderBy(priceCandles.startAt);
    expect(rows.map((r) => [r.startAt.toISOString(), r.close])).toEqual([
      ['2026-12-02T00:00:00.000Z', '3'],
      ['2026-12-02T01:00:00.000Z', '3.5'],
    ]);
    await expectDbRefusal(
      handle.db.execute(sql`delete from price_candles`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('writes market figures at their hour, the last reading of an hour winning; read-only for the app', async () => {
    const subject = `T${randomAddress().slice(2, 10)}`;
    const figure = (minute: number, value: string, metric = 'funding') => ({
      venue: 'hyperliquid',
      metric,
      subject,
      value,
      at: new Date(Date.UTC(2026, 11, 2, 10, minute)),
    });
    expect(await recordMarketMetrics(handle.db, [figure(5, '0.0001'), figure(50, '0.0002')])).toBe(1);
    // A later reading of the same hour replaces it; a malformed metric and a future figure stay out.
    const future = { ...figure(0, '1'), at: new Date(Date.now() + 86_400_000) };
    expect(await recordMarketMetrics(handle.db, [figure(55, '0.0003'), figure(1, '1', 'Bad Metric'), future])).toBe(1);
    const rows = await handle.db.select().from(marketMetrics).where(eq(marketMetrics.subject, subject));
    expect(rows.map((r) => [r.ts.toISOString(), r.value])).toEqual([['2026-12-02T10:00:00.000Z', '0.0003']]);
    await expectDbRefusal(
      handle.db.execute(sql`delete from market_metrics`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('adds liquidations counted a little at a time to the figure of their hour, and sums a day of them', async () => {
    const subject = `L${randomAddress().slice(2, 10)}`;
    const liq = (minute: number, value: string, venue = 'binance') => ({
      venue,
      metric: 'liquidations-long',
      subject,
      value,
      at: new Date(Date.UTC(2026, 11, 2, 10, minute)),
    });
    expect(await addMarketMetrics(handle.db, [liq(5, '100.5'), liq(50, '20')])).toBe(1);
    expect(await addMarketMetrics(handle.db, [liq(55, '9.5'), liq(70, '1'), liq(5, '3', 'okx')])).toBe(3);
    const since = new Date(Date.UTC(2026, 11, 2, 0));
    const sums = await marketSumsBetween(handle.db, ['liquidations-long'], since, new Date(Date.UTC(2026, 11, 3)));
    const mine = sums.filter((r) => r.subject === subject).toSorted((a, b) => a.venue.localeCompare(b.venue));
    expect(mine.map((r) => [r.venue, Number(r.value)])).toEqual([
      ['binance', 131],
      ['okx', 3],
    ]);
  });

  it('records one market signal per rule, coin and day, and reads the price after it', async () => {
    const subject = `S${randomAddress().slice(2, 10)}`;
    const at = (day: number, hour: number) => new Date(Date.UTC(2026, 10, day, hour, 20));
    const signal = (hour: number, price: string, direction: 'up' | 'down' = 'down') => ({
      kind: 'crowd-long',
      subject,
      direction,
      price,
      facts: { crowdLongShare: '0.77' },
      at: at(1, hour),
    });
    // The first reading of the day wins; a later one, and a malformed one, are left out.
    expect(await recordMarketSignals(handle.db, [signal(10, '100'), signal(9, '99'), signal(12, '0')])).toBe(1);
    expect(await recordMarketSignals(handle.db, [signal(15, '101')])).toBe(0);
    const price = (day: number, hour: number, value: string) => ({
      venue: 'hyperliquid',
      metric: 'price',
      subject,
      value,
      at: at(day, hour),
    });
    await recordMarketMetrics(handle.db, [price(2, 9, '95'), price(4, 11, '90'), price(8, 15, '80')]);
    const rows = (await signalObservations(handle.db, '2026-11-01')).filter((r) => r.subject === subject);
    // Detected at 09:00: a day later is 09:00 of the 2nd; three days later within 3 hours; the 7th
    // day's price came too late.
    expect(rows.map((r) => [r.detectedAt.toISOString(), r.price, r.after1d, r.after3d, r.after7d])).toEqual([
      ['2026-11-01T09:00:00.000Z', '99', '95', '90', null],
    ]);
    await expectDbRefusal(
      handle.db.execute(sql`delete from market_signals`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('replaces the incentive campaigns of a source, keeping https links only; read-only for the app', async () => {
    const campaign = (id: string, url: string) => ({
      id,
      chainId: 'eip155:1',
      name: `Supply ${id}`,
      action: 'lend' as const,
      protocol: 'aave',
      protocolName: 'Aave',
      protocolUrl: 'https://aave.com',
      depositSymbols: ['USDE'],
      depositPrices: ['1.0001'],
      tvlUsd: '780000000',
      apr: '4.75',
      nativeApr: null,
      rewardSymbols: ['USDE'],
      endsAt: new Date('2026-12-31T00:00:00Z'),
      url,
    });
    expect(
      await replaceIncentiveCampaigns(handle.db, 'test-campaigns', [
        campaign('a', 'https://app.aave.com'),
        campaign('b', 'javascript:alert(1)'),
      ]),
    ).toBe(2);
    // A plain http link is not kept either.
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- checks that a plain http link is refused
    expect(await replaceIncentiveCampaigns(handle.db, 'test-campaigns', [campaign('b', 'http://x.y')])).toBe(1);
    const rows = await handle.db
      .select()
      .from(incentiveCampaigns)
      .where(eq(incentiveCampaigns.source, 'test-campaigns'));
    expect(rows.map((r) => [r.id, r.url, r.depositPrices, r.endsAt?.toISOString()])).toEqual([
      ['b', null, ['1.0001'], '2026-12-31T00:00:00.000Z'],
    ]);
    await expectDbRefusal(
      handle.db.execute(sql`delete from incentive_campaigns`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('replaces the protocols of a source as a whole, read-only for the application role', async () => {
    const protocol = (slug: string, tvlUsd: string) => ({
      slug,
      name: slug.toUpperCase(),
      category: 'Lending',
      tvlUsd,
      tvlChange7d: '-1.5',
      listedAt: new Date('2024-08-26T09:40:26Z'),
      audits: 2,
      url: null,
      lastHack: { at: new Date('2026-03-12T00:00:00Z'), lostUsd: '862000' },
    });
    expect(await replaceProtocols(handle.db, 'test-protocols', [protocol('a', '1'), protocol('b', '2')])).toBe(2);
    expect(await replaceProtocols(handle.db, 'test-protocols', [protocol('a', '3.5')])).toBe(1);
    const rows = await handle.db.select().from(protocols).where(eq(protocols.source, 'test-protocols'));
    expect(rows.map((r) => [r.slug, r.tvlUsd, r.audits, r.lastHackAt?.toISOString(), r.lastHackLostUsd])).toEqual([
      ['a', '3.5', 2, '2026-03-12T00:00:00.000Z', '862000'],
    ]);
    await expectDbRefusal(handle.db.execute(sql`delete from protocols`), /permission denied/, INSUFFICIENT_PRIVILEGE);
  });

  it('prices are a hypertable readable by the application role', async () => {
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM timescaledb_information.hypertables WHERE hypertable_name = 'prices'`,
    );
    expect(rows[0]?.n).toBe(1);
    await expect(handle.db.execute(sql`select count(*) from prices`)).resolves.toBeDefined();
  });
});

describe('scheduler', () => {
  it('lists wallet ids of every tenant, without addresses', async () => {
    const refs = await listWalletRefs(handle.db);
    expect(refs).toEqual(
      expect.arrayContaining([
        { tenantId: alice.tenantId, walletId: aliceWallet },
        { tenantId: bob.tenantId, walletId: bobWallet },
      ]),
    );
    // Without a tenant context the application role still sees no wallet row.
    expect(await handle.db.select().from(wallets)).toEqual([]);
  });
});

describe('job status (admin page, ADR 0031)', () => {
  it('keeps the last run of each job, its last success and failure, and the counts; the app only reads it', async () => {
    const run = (ok: boolean, at: string, error: string | null) =>
      handle.db.execute(
        sql`SELECT app.record_job_run('test-job', 'portfolio', ${at}::timestamptz, ${at}::timestamptz, ${ok}, ${ok ? 7 : null}, ${error})`,
      );
    await run(true, '2026-12-05T10:00:00Z', null);
    await run(false, '2026-12-05T11:00:00Z', 'boom');
    const { rows } = await handle.db.execute<{
      last_ok: boolean;
      last_error: string | null;
      last_result: string | null;
      last_success_at: Date;
      runs: string;
      failures: string;
    }>(
      sql`SELECT last_ok, last_error, last_result, last_success_at, runs, failures FROM job_status WHERE job = 'test-job'`,
    );
    expect(rows[0]).toMatchObject({ last_ok: false, last_error: 'boom', last_result: null, runs: '2', failures: '1' });
    expect(new Date(rows[0]?.last_success_at ?? 0).toISOString()).toBe('2026-12-05T10:00:00.000Z');
    await expectDbRefusal(
      handle.db.execute(sql`UPDATE job_status SET runs = 0 WHERE job = 'test-job'`),
      /permission denied/,
    );
  });
});
