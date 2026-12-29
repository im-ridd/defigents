import type {
  CompositionResponse,
  CreateInviteResponse,
  PnlResponse,
  DetectWalletResponse,
  HistoryResponse,
  PortfolioResponse,
  PriceHistoryResponse,
  WalletListResponse,
  WalletSummary,
} from '@defigents/api-contract';
import type { RefreshRequest, WalletJobData } from '@defigents/jobs';
import { queryAsOwner } from '@defigents/db/testing';
import { PnlRepository, priceIn, PriceNeeds } from '../src/portfolio/pnl-repository.ts';
import type { WalletLookups } from '../src/portfolio/wallet-lookups.ts';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  reauthenticate,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
} from './support/harness.ts';

/** Public, well-known addresses only (never the user's wallets). */
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const ETH = 'eip155:1/slip44:60';
const ETH_ARB = 'eip155:42161/slip44:60';
const SCAM = 'eip155:1/erc20:0x000000000000000000000000000000000000dead';
/** Gnosis is switched off for everyone (migration 0123). */
const XDAI = 'eip155:100/slip44:700';

const requested: WalletJobData[] = [];
const refreshes: RefreshRequest[] = [];
/** A public address (the USDC mint), valid as a Solana wallet. */
const SOLANA_ADDRESS_FOR_REFRESH = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** The worker's answers, as a fake: one known name, one unknown, one service that is down. */
const lookups: WalletLookups = {
  resolveName: (name) => {
    if (name === 'vitalik.eth') return Promise.resolve({ status: 'resolved', namespace: 'eip155', address: VITALIK });
    if (name === 'nobody.eth') return Promise.resolve({ status: 'not-found' });
    if (name === 'brad.crypto') return Promise.resolve({ status: 'unsupported' });
    return Promise.resolve(undefined);
  },
  accountsExist: (name) => {
    if (name === 'steemit') return Promise.resolve({ exists: { steem: true, hive: false } });
    // A Hive account named like an ENS name.
    if (name === 'vitalik.eth') return Promise.resolve({ exists: { steem: false, hive: true } });
    return Promise.resolve(undefined);
  },
  traderAccount: () => Promise.resolve(undefined),
};

let t: TestApp;
let alice: Account;
let tenant: string;

beforeAll(async () => {
  const trigger = {
    request: (ref: WalletJobData): Promise<void> => {
      requested.push(ref);
      return Promise.resolve();
    },
    refresh: (request: RefreshRequest): Promise<void> => {
      refreshes.push(request);
      return Promise.resolve();
    },
    checkExchange: () => Promise.resolve(),
  };
  t = await startApp({}, { snapshotTrigger: trigger, walletLookups: lookups });
  alice = await setupAccount(t.app, 'Alice portfolio');
  tenant = alice.me.tenants[0]?.id ?? '';
});

afterAll(async () => {
  await t.close();
});

const base = (): string => `/api/tenants/${tenant}`;

async function addWallet(address: string, family: string, label: string): Promise<WalletSummary> {
  const response = await alice.client.post(`${base()}/wallets`, { family, address, label, tags: ['test', 'test'] });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body as WalletSummary;
}

/** Writes a snapshot as the worker would (owner connection, test only). */
async function snapshot(
  walletId: string,
  ts: string,
  covered: string[],
  balances: [string, string, number][],
): Promise<void> {
  const owner = inject('ownerUrl');
  await queryAsOwner(
    owner,
    `INSERT INTO balance_snapshot_runs (tenant_id, wallet_id, ts, covered) VALUES ($1, $2, $3, $4)`,
    [tenant, walletId, ts, covered],
  );
  for (const [assetId, raw, decimals] of balances) {
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshots (tenant_id, wallet_id, asset_id, ts, raw, decimals, source) VALUES ($1, $2, $3, $4, $5, $6, 'test')`,
      [tenant, walletId, assetId, ts, raw, decimals],
    );
  }
}

describe('wallets', () => {
  it('recognises the family of a pasted address', async () => {
    const response = await alice.client.post(`${base()}/wallets/detect`, { address: VITALIK });
    expect(response.status).toBe(200);
    expect(response.body as DetectWalletResponse).toEqual({
      candidates: [{ family: 'eip155', address: VITALIK.toLowerCase(), name: null }],
      nameService: null,
      nameStatus: null,
    });
  });

  it('resolves names through the worker, and says when it could not', async () => {
    const detect = async (address: string): Promise<DetectWalletResponse> =>
      (await alice.client.post(`${base()}/wallets/detect`, { address })).body as DetectWalletResponse;
    // The ENS name, and the Hive account with the same name: the user picks.
    expect(await detect('Vitalik.eth')).toEqual({
      candidates: [
        { family: 'eip155', address: VITALIK.toLowerCase(), name: 'vitalik.eth' },
        { family: 'hive', address: 'vitalik.eth', name: null },
      ],
      nameService: 'ENS',
      nameStatus: 'resolved',
    });
    expect(await detect('nobody.eth')).toMatchObject({ candidates: [], nameService: 'ENS', nameStatus: 'not-found' });
    expect(await detect('brad.crypto')).toMatchObject({ candidates: [], nameStatus: 'unsupported' });
    expect(await detect('offline.sol')).toMatchObject({ candidates: [], nameStatus: 'unavailable' });
  });

  it('proposes Steem/Hive only where the account exists, both when it cannot be checked', async () => {
    const families = async (address: string): Promise<string[]> =>
      ((await alice.client.post(`${base()}/wallets/detect`, { address })).body as DetectWalletResponse).candidates.map(
        (c) => c.family,
      );
    expect(await families('steemit')).toEqual(['steem']);
    expect(await families('unchecked')).toEqual(['steem', 'hive']);
  });

  it('adds a wallet once, normalised, and asks the worker for a snapshot right away', async () => {
    const wallet = await addWallet(VITALIK, 'eip155', 'Pubblico');
    expect(wallet).toMatchObject({
      family: 'eip155',
      address: VITALIK.toLowerCase(),
      tags: ['test'],
      activeChains: [],
    });
    expect(requested).toContainEqual({ tenantId: tenant, walletId: wallet.id });
    const again = await alice.client.post(`${base()}/wallets`, { family: 'eip155', address: VITALIK, label: 'x' });
    expect(again.status).toBe(409);
    expect(errorCode(again)).toBe('WALLET_EXISTS');
  });

  it('refreshes on request, once a minute per workspace, for the operator only', async () => {
    const wallet = await addWallet(SOLANA_ADDRESS_FOR_REFRESH, 'solana', 'Refresh');
    const first = await alice.client.post(`${base()}/refresh`, { walletId: wallet.id });
    expect(first.body).toEqual({ queued: true, retryAfterSeconds: 60 });
    expect(refreshes).toEqual([{ tenantId: tenant, walletId: wallet.id }]);
    const again = await alice.client.post(`${base()}/refresh`, {});
    expect(again.body).toMatchObject({ queued: false });
    expect((again.body as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
    expect(refreshes).toHaveLength(1);
    const foreign = '00000000-0000-4000-8000-000000000999';
    expect(errorCode(await alice.client.post(`${base()}/refresh`, { walletId: foreign }))).toBe('NOT_FOUND');
    const bob = await setupAccount(t.app, 'Bob refresh');
    expect(errorCode(await bob.client.post(`${base()}/refresh`, {}))).toBe('NOT_FOUND');
    const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
    const carol = (await acceptInvite(t.app, invite.url, 'Carol refresh')).client;
    const own = (await carol.me()).tenants[0]?.id ?? '';
    expect(errorCode(await carol.post(`/api/tenants/${own}/refresh`, {}))).toBe('FORBIDDEN');
    expect(refreshes).toHaveLength(1);
  });

  it('refuses an address that does not belong to the chosen family', async () => {
    const response = await alice.client.post(`${base()}/wallets`, { family: 'solana', address: VITALIK, label: 'x' });
    expect(errorCode(response)).toBe('INVALID_WALLET');
  });

  it('renames and retags a wallet', async () => {
    const wallet = await addWallet('steemit', 'steem', 'Steem');
    const response = await alice.client.patch(`${base()}/wallets/${wallet.id}`, {
      label: 'Fondazione',
      tags: ['steem'],
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ label: 'Fondazione', tags: ['steem'] });
  });

  it('asks for a passkey confirmation before deleting a wallet and its history', async () => {
    const wallet = await addWallet('hiveio', 'hive', 'Hive');
    const client = await loginWithPasskey(t.app, alice.authenticator);
    const refused = await client.delete(`${base()}/wallets/${wallet.id}`);
    expect(errorCode(refused)).toBe('REAUTH_REQUIRED');
    expect((await reauthenticate(client, alice.authenticator)).status).toBe(200);
    expect((await client.delete(`${base()}/wallets/${wallet.id}`)).status).toBe(200);
    const list = (await client.get(`${base()}/wallets`)).body as WalletListResponse;
    expect(list.wallets.map((w) => w.id)).not.toContain(wallet.id);
  });

  it('hides another workspace entirely', async () => {
    const bob = await setupAccount(t.app, 'Bob portfolio');
    const response = await bob.client.get(`${base()}/wallets`);
    expect(response.status).toBe(404);
  });
});

describe('portfolio', () => {
  it('values the latest covered snapshot of each chain, keeps failed chains at their last values and hides spam', async () => {
    const wallet = (await alice.client.get(`${base()}/wallets`)).body as WalletListResponse;
    const vitalik = wallet.wallets.find((w) => w.family === 'eip155');
    if (!vitalik) throw new Error('wallet missing');
    const owner = inject('ownerUrl');
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, decimals, spam, source) VALUES ($1, 'eip155:1', 'SCAM', 18, true, 'test') ON CONFLICT (id) DO UPDATE SET spam = true`,
      [SCAM],
    );
    // The coin rows need the symbol (other test files may or may not have stored it already).
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, name, decimals, spam, source) VALUES ($1, 'eip155:1', 'ETH', 'Ether', 18, false, 'test')
       ON CONFLICT (id) DO UPDATE SET symbol = EXCLUDED.symbol, spam = false`,
      [ETH],
    );
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, decimals, spam, source) VALUES ($1, 'eip155:100', 'xDAI', 18, false, 'test')
       ON CONFLICT (id) DO NOTHING`,
      [XDAI],
    );
    const now = Date.now();
    const day = (d: number): string => new Date(now - d * 86_400_000).toISOString();
    // Prices from before the 7-day window: the first snapshot is held flat back to its start.
    for (const [asset, usd] of [
      [ETH, '2000'],
      [ETH_ARB, '2000'],
      [SCAM, '1000'],
      [XDAI, '1'],
    ] as const) {
      await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, $2, $3, 'test')`, [
        asset,
        day(8),
        usd,
      ]);
    }
    await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, $2, '3000', 'test')`, [
      ETH,
      day(0.5),
    ]);
    // Day 3: every chain covered, one of which was switched off later: it is not in today's total nor late.
    // Day 1: Arbitrum failed (not covered), Ethereum covered.
    await snapshot(
      vitalik.id,
      day(3),
      ['eip155:1', 'eip155:42161', 'eip155:100'],
      [
        [ETH, '1000000000000000000', 18],
        [ETH_ARB, '500000000000000000', 18],
        [XDAI, '5000000000000000000', 18],
      ],
    );
    await snapshot(
      vitalik.id,
      day(1),
      ['eip155:1'],
      [
        [ETH, '2000000000000000000', 18],
        [SCAM, '1000000000000000000', 18],
      ],
    );

    const response = await alice.client.get(`${base()}/portfolio`);
    expect(response.status).toBe(200);
    const portfolio = response.body as PortfolioResponse;
    // 2 ETH × 3000 + 0.5 ETH (Arbitrum, carried) × 2000 = 7000; the scam token is hidden.
    expect(portfolio.totalUsd).toBe('7000');
    expect(portfolio.hidden).toEqual({ spam: 1, unpriced: 0 });
    expect(portfolio.byChain.map((c) => [c.name, c.valueUsd])).toEqual([
      ['Ethereum', '6000'],
      ['Arbitrum One', '1000'],
    ]);
    expect(portfolio.asOf).toBe(day(3));
    expect(portfolio.late).toEqual([
      { chainId: 'eip155:42161', name: 'Arbitrum One', since: day(3) },
      { chainId: 'eip155:1', name: 'Ethereum', since: day(1) },
    ]);

    // Hidden assets can be listed, but spam never counts.
    const withHidden = (await alice.client.get(`${base()}/portfolio?includeHidden=true`)).body as PortfolioResponse;
    expect(withHidden.totalUsd).toBe('7000');
    expect(withHidden.assets.find((a) => a.assetId === SCAM)).toMatchObject({ spam: true });

    const history = (await alice.client.get(`${base()}/portfolio/history?range=7d`)).body as HistoryResponse;
    expect(history.points.length).toBeGreaterThan(10);
    // The chart keeps the past as it was, the 5 dollars on the chain switched off included.
    expect(history.points.at(-1)?.totalUsd).toBe('7005');
    expect(history.points[0]?.totalUsd).toBe('3005');

    // Coins: ETH of Ethereum is one row (Arbitrum's ETH is priced apart in this test).
    expect(portfolio.coins.find((c) => c.key === 'ethereum')).toMatchObject({ assetIds: [ETH], valueUsd: '6000' });
    // The price of one asset over the range, carried forward from before it.
    const price = (await alice.client.get(`${base()}/prices/history?assetId=${encodeURIComponent(ETH)}&range=7d`))
      .body as PriceHistoryResponse;
    expect(price.points[0]?.usd).toBe('2000');
    expect(price.points.at(-1)?.usd).toBe('3000');
    // The candle where the price moved opens at the previous close.
    expect(price.points.find((p) => p.usd === '3000')).toMatchObject({ open: '2000', high: '3000', low: '2000' });
    const hourly = (await alice.client.get(`${base()}/prices/history?assetId=${encodeURIComponent(ETH)}&range=1d`))
      .body as PriceHistoryResponse;
    expect(hourly.points.length).toBeGreaterThanOrEqual(24);
    expect(hourly.points.at(-1)).toMatchObject({ usd: '3000', open: '3000', high: '3000', low: '3000' });
    expect(hourly.source).toBeNull();
    // Candles of an exchange, once the worker stored them, replace our own readings (ADR 0021).
    await queryAsOwner(
      owner,
      `INSERT INTO price_candles (asset_id, interval, start_at, open, high, low, close, source)
       SELECT $1, '1h', date_trunc('hour', now()) - make_interval(hours => i), 3010, 3100, 2900, 3050, 'binance-candles'
         FROM generate_series(0, 30) AS i`,
      [ETH],
    );
    const real = (await alice.client.get(`${base()}/prices/history?assetId=${encodeURIComponent(ETH)}&range=1d`))
      .body as PriceHistoryResponse;
    expect(real.source).toBe('binance-candles');
    expect(real.points.at(-1)).toMatchObject({ usd: '3050', high: '3100', low: '2900' });
    // The 24h change takes the price a day ago from those hourly candles: 2 ETH × (3000 − 3010).
    const withCandles = (await alice.client.get(`${base()}/portfolio`)).body as PortfolioResponse;
    expect(withCandles.coins.find((c) => c.key === 'ethereum')?.change24hUsd).toBe('-20');

    // One wallet's own view.
    const others = wallet.wallets.filter((w) => w.id !== vitalik.id);
    const own = (await alice.client.get(`${base()}/portfolio?walletId=${vitalik.id}`)).body as PortfolioResponse;
    expect(own.totalUsd).toBe('7000');
    expect(own.byWallet.map((w) => w.walletId)).toEqual([vitalik.id]);
    const other = others[0];
    if (!other) throw new Error('second wallet missing');
    const empty = (await alice.client.get(`${base()}/portfolio?walletId=${other.id}`)).body as PortfolioResponse;
    expect(empty.totalUsd).toBe('0');
    expect(empty.assets).toEqual([]);
    const otherHistory = (await alice.client.get(`${base()}/portfolio/history?range=7d&walletId=${other.id}`))
      .body as HistoryResponse;
    expect(otherHistory.points).toEqual([]);
    const unknown = await alice.client.get(`${base()}/portfolio?walletId=00000000-0000-4000-8000-000000000000`);
    expect(errorCode(unknown)).toBe('NOT_FOUND');
  });

  it('weighs the portfolio for the analytics, with the same total as the home page, to members only', async () => {
    const response = await alice.client.get(`${base()}/analytics/composition`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as CompositionResponse;
    const home = (await alice.client.get(`${base()}/portfolio`)).body as PortfolioResponse;
    expect(body.totalUsd).toBe(home.totalUsd);
    expect(body.coins[0]).toMatchObject({ key: 'ethereum' });
    expect(body.places.map((p) => p.place)).toEqual(['wallets']);
    const bob = await setupAccount(t.app, 'Bob analytics');
    expect(errorCode(await bob.client.get(`${base()}/analytics/composition`))).toBe('NOT_FOUND');
    expect(errorCode(await bob.client.get(`${base()}/analytics/pnl`))).toBe('NOT_FOUND');
  });

  it('reads for each moment the last price up to it, without the whole stored series', async () => {
    const asset = 'eip155:1/erc20:0x00000000000000000000000000000000000000aa';
    const at = (minute: number): Date => new Date(Date.UTC(2026, 0, 1, 0, minute));
    await queryAsOwner(
      inject('ownerUrl'),
      `INSERT INTO prices (asset_id, ts, usd, source)
       SELECT $1, $2::timestamptz + make_interval(mins => n), n, 'test' FROM generate_series(0, 99) AS n`,
      [asset, at(0).toISOString()],
    );
    const needs = new PriceNeeds()
      .add(asset, at(10))
      .add(asset, new Date(at(20).getTime() + 1))
      .add(asset, at(-5));
    const series = (await new PnlRepository(t.database.db).priceSeries(needs)).get(asset);
    // One price per moment that has one before it, and the latest.
    expect(series?.usd).toEqual(['10', '20', '99']);
    const price = (when: Date) => priceIn(series, when.getTime(), 60_000);
    expect([price(at(10)), price(new Date(at(20).getTime() + 1)), price(at(-5)), price(at(99))]).toEqual([
      '10',
      '20',
      undefined,
      '99',
    ]);
  });

  it('gives the profit and loss of the coins: without history, the cost is the price of the first day seen', async () => {
    // A daily price near the first snapshot (the same 2,000 as the week before).
    await queryAsOwner(
      inject('ownerUrl'),
      `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now() - interval '3 days 1 hour', '2000', 'test')`,
      [ETH],
    );
    const response = await alice.client.get(`${base()}/analytics/pnl`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as PnlResponse;
    const eth = body.coins.find((c) => c.key === 'ethereum');
    // 2 ETH held, first seen three days ago at 2,000 each: 4,000 of cost, 6,000 of value now.
    expect(eth).toMatchObject({ value: { usd: '6000' }, cost: { usd: '4000' }, unrealized: { usd: '2000' } });
    expect(eth?.since).not.toBeNull();
  });
});
