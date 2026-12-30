import type {
  ActivityCoinsResponse,
  ActivityResponse,
  EarnResponse,
  ExploreResponse,
  FeesResponse,
  HistoryResponse,
  PositionsResponse,
  WalletSummary,
} from '@defigents/api-contract';
import { queryAsOwner } from '@defigents/db/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { errorCode, setupAccount, startApp, type Account, type TestApp } from './support/harness.ts';

/** Public, well-known address only (never the user's wallets). */
const VITALIK = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const ETHEREUM = 'eip155:1';
const ETH = 'eip155:1/slip44:60';
const USDC = 'eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const SPAM = 'eip155:1/erc20:0x000000000000000000000000000000000000dead';
/** A token nobody flagged and nobody prices: a fake lookalike of a real one. */
const UNKNOWN = 'eip155:1/erc20:0x00000000000000000000000000000000000000bb';

let t: TestApp;
let alice: Account;
let tenant: string;
let wallet: WalletSummary;

const base = (): string => `/api/tenants/${tenant}`;

async function transaction(hash: string, ts: string, fee: string | null, movements: [string, string][]): Promise<void> {
  const owner = inject('ownerUrl');
  await queryAsOwner(
    owner,
    `INSERT INTO wallet_transactions (tenant_id, wallet_id, chain_id, hash, block_number, ts, status, kind, fee,
       fee_asset_id, counterparty, complete, source)
     VALUES ($1, $2, $3, $4, 1, $5, 'success', 'swap', $6, $7, '0x0000000000000000000000000000000000000001', true, 'test')`,
    [tenant, wallet.id, ETHEREUM, hash, ts, fee, ETH],
  );
  for (const [asset, delta] of movements) {
    await queryAsOwner(
      owner,
      `INSERT INTO wallet_movements (tenant_id, wallet_id, chain_id, hash, asset_id, delta) VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenant, wallet.id, ETHEREUM, hash, asset, delta],
    );
  }
}

async function activity(query = ''): Promise<ActivityResponse> {
  const response = await alice.client.get(`${base()}/activity${query}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as ActivityResponse;
}

beforeAll(async () => {
  t = await startApp();
  alice = await setupAccount(t.app, 'Alice activity');
  tenant = alice.me.tenants[0]?.id ?? '';
  const added = await alice.client.post(`${base()}/wallets`, { family: 'eip155', address: VITALIK, label: 'Public' });
  wallet = added.body as WalletSummary;
  const owner = inject('ownerUrl');
  await queryAsOwner(
    owner,
    `INSERT INTO assets (id, chain_id, symbol, name, decimals, spam, source) VALUES
       ($1, 'eip155:1', 'ETH', 'Ether', 18, false, 'test'),
       ($2, 'eip155:1', 'USDC', 'USD Coin', 6, false, 'test'),
       ($3, 'eip155:1', 'CLAIM', 'Claim reward', 18, true, 'test')
     ON CONFLICT (id) DO UPDATE SET decimals = EXCLUDED.decimals, spam = EXCLUDED.spam, symbol = EXCLUDED.symbol`,
    [ETH, USDC, SPAM],
  );
  // A swap (USDC out, ETH in), an older receive, and an airdrop of spam sent by someone else.
  await transaction('0x03', '2026-03-01T00:00:00Z', '21000000000000', [
    [USDC, '-1500000'],
    [ETH, '500000000000000000'],
  ]);
  await transaction('0x02', '2026-02-01T00:00:00Z', null, [[USDC, '2000000']]);
  await transaction('0x01', '2026-01-01T00:00:00Z', null, [[SPAM, '1000000000000000000000']]);
  await transaction('0x00', '2025-12-01T00:00:00Z', null, [[UNKNOWN, '71000000']]);
  // Half a cent of a real token: dust when someone else sends it, kept when the wallet sends it.
  await transaction('0x0a', '2025-11-01T00:00:00Z', null, [[USDC, '5000']]);
  await transaction('0x0b', '2025-10-01T00:00:00Z', '21000000000000', [[USDC, '-5000']]);
  // Real tokens have prices; the lookalike does not.
  await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '1', 'test')`, [USDC]);
});

afterAll(async () => {
  await t.close();
});

describe('activity', () => {
  it('lists transactions newest first, with exact signed amounts and the fee', async () => {
    const { items, next } = await activity();
    expect(items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x0b']);
    expect(items[0]).toMatchObject({
      walletLabel: 'Public',
      chainName: 'Ethereum',
      kind: 'swap',
      fee: { amount: '0.000021', symbol: 'ETH' },
    });
    expect(items[0]?.movements.map((m) => [m.symbol, m.amount])).toEqual([
      ['USDC', '-1.5'],
      ['ETH', '0.5'],
    ]);
    expect(next).toBeNull();
  });

  it('hides spam and dust from others, each unless asked on its own', async () => {
    const spam = await activity('?spam=show');
    expect(spam.items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x01', '0x00', '0x0b']);
    expect(spam.items[2]?.movements[0]?.spam).toBe(true);
    const dust = await activity('?includeDust=true');
    expect(dust.items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x0a', '0x0b']);
    const all = await activity('?spam=show&includeDust=true');
    expect(all.items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x01', '0x00', '0x0a', '0x0b']);
  });

  it('measures a swap today: what was received is worth now, against the coins given had they been kept', async () => {
    const owner = inject('ownerUrl');
    // Coins of this test only (other files price ETH and USDC at the same time).
    const given = 'eip155:1/erc20:0x00000000000000000000000000000000000000c1';
    const got = 'eip155:1/erc20:0x00000000000000000000000000000000000000c2';
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, decimals, spam, source) VALUES ($1, 'eip155:1', 'GIVE', 0, false, 'test'),
         ($2, 'eip155:1', 'GOT', 0, false, 'test') ON CONFLICT (id) DO NOTHING`,
      [given, got],
    );
    await queryAsOwner(
      owner,
      `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, '2026-03-31T12:00:00Z', '2', 'test'),
         ($1, now(), '3', 'test'), ($2, now(), '7', 'test')`,
      [given, got],
    );
    await transaction('0x0c', '2026-04-01T00:00:00Z', null, [
      [given, '-10'],
      [got, '4'],
    ]);
    try {
      const swap = (await activity()).items.find((i) => i.hash === '0x0c')?.swap;
      // 10 GIVE were worth $20 then; kept they would be worth $30, the 4 GOT received are worth $28.
      expect(swap).toEqual({ thenUsd: '20', keptUsd: '30', receivedUsd: '28', resultUsd: '-2' });
    } finally {
      await queryAsOwner(owner, `DELETE FROM wallet_movements WHERE hash = '0x0c'`, []);
      await queryAsOwner(owner, `DELETE FROM wallet_transactions WHERE hash = '0x0c'`, []);
    }
  });

  it('pages with a cursor', async () => {
    const first = await activity('?limit=1');
    expect(first.items.map((i) => i.hash)).toEqual(['0x03']);
    const second = await activity(`?limit=1&before=${first.next ?? ''}`);
    expect(second.items.map((i) => i.hash)).toEqual(['0x02']);
  });

  it('filters by the assets of a coin', async () => {
    expect((await activity(`?assetIds=${ETH},${SPAM}`)).items.map((i) => i.hash)).toEqual(['0x03']);
    expect((await activity(`?assetIds=${USDC}`)).items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x0b']);
  });

  it('lists the coins moved, for the filter', async () => {
    const response = await alice.client.get(`${base()}/activity/coins?walletId=${wallet.id}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { coins } = response.body as ActivityCoinsResponse;
    expect(coins.find((c) => c.assetIds.includes(USDC))?.symbol).toBe('USDC');
    const bob = await setupAccount(t.app, 'Bob coins');
    expect(errorCode(await bob.client.get(`${base()}/activity/coins`))).toBe('NOT_FOUND');
  });

  it('lists the networks with transactions to show, read or not yet', async () => {
    const networks = async (query = ''): Promise<unknown> => {
      const response = await alice.client.get(`${base()}/activity/networks${query}`);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body;
    };
    // No history read yet for the wallet: nothing to list.
    expect(await networks()).toEqual({ networks: [] });
    const owner = inject('ownerUrl');
    await queryAsOwner(
      owner,
      `INSERT INTO history_sync (tenant_id, wallet_id, chain_id, source, state, complete) VALUES ($1, $2, $3, 'test', '', false)
       ON CONFLICT DO NOTHING`,
      [tenant, wallet.id, ETHEREUM],
    );
    expect(await networks(`?walletId=${wallet.id}`)).toEqual({ networks: [{ chainId: ETHEREUM, name: 'Ethereum' }] });
    // The activity tells which wallets still have older transactions to read, and on which networks.
    const activity = (await alice.client.get(`/api/tenants/${tenant}/activity`)).body as ActivityResponse;
    expect(activity.syncing).toBe(true);
    expect(activity.syncingWallets).toEqual([{ walletId: wallet.id, label: wallet.label, chains: ['Ethereum'] }]);
    // The wallet list says it too, for the notice on every page: only on networks the wallet is active on.
    const listed = async (): Promise<WalletSummary | undefined> =>
      ((await alice.client.get(`${base()}/wallets`)).body as { wallets: WalletSummary[] }).wallets.find(
        (w) => w.id === wallet.id,
      );
    expect((await listed())?.historyPending).toEqual([]);
    await queryAsOwner(
      owner,
      `INSERT INTO wallet_chains (tenant_id, wallet_id, chain_id, source) VALUES ($1, $2, $3, 'test') ON CONFLICT DO NOTHING`,
      [tenant, wallet.id, ETHEREUM],
    );
    expect((await listed())?.historyPending).toEqual(['Ethereum']);
    // A network whose last step failed is not "still reading": the operator page shows its error.
    await queryAsOwner(owner, `UPDATE history_sync SET last_error = 'HTTP 403' WHERE wallet_id = $1`, [wallet.id]);
    expect((await listed())?.historyPending).toEqual([]);
    const failing = (await alice.client.get(`/api/tenants/${tenant}/activity`)).body as ActivityResponse;
    expect(failing.syncingWallets).toEqual([]);
    await queryAsOwner(owner, `DELETE FROM wallet_chains WHERE wallet_id = $1`, [wallet.id]);
    await queryAsOwner(owner, `DELETE FROM history_sync WHERE wallet_id = $1`, [wallet.id]);
  });

  it('filters by wallet, and refuses wallets of other workspaces', async () => {
    expect((await activity(`?walletId=${wallet.id}`)).items).toHaveLength(3);
    const bob = await setupAccount(t.app, 'Bob activity');
    const other = await bob.client.get(`/api/tenants/${bob.me.tenants[0]?.id ?? ''}/activity?walletId=${wallet.id}`);
    expect(errorCode(other)).toBe('NOT_FOUND');
    const foreign = await bob.client.get(`${base()}/activity`);
    expect(errorCode(foreign)).toBe('NOT_FOUND');
  });
});

describe('value before the wallet was added', () => {
  it('is rebuilt backwards from the first snapshot once the history is complete', async () => {
    const owner = inject('ownerUrl');
    const history = async (): Promise<HistoryResponse> => {
      const response = await alice.client.get(`${base()}/portfolio/history?range=all`);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body as HistoryResponse;
    };
    // First snapshot after every transaction: 0.5 USDC left, 0.5 ETH minus two fees.
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshot_runs (tenant_id, wallet_id, ts, covered) VALUES ($1, $2, '2026-04-01T00:00:00Z', $3)`,
      [tenant, wallet.id, [ETHEREUM]],
    );
    for (const [asset, raw, decimals] of [
      [USDC, '500000', 6],
      [ETH, '499958000000000000', 18],
    ] as const) {
      await queryAsOwner(
        owner,
        `INSERT INTO balance_snapshots (tenant_id, wallet_id, asset_id, ts, raw, decimals, source)
         VALUES ($1, $2, $3, '2026-04-01T00:00:00Z', $4, $5, 'test')`,
        [tenant, wallet.id, asset, raw, decimals],
      );
    }
    for (const [asset, usd] of [
      [ETH, '2000'],
      [USDC, '1'],
    ] as const) {
      await queryAsOwner(
        owner,
        `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, '2025-09-01T00:00:00Z', $2, 'test')`,
        [asset, usd],
      );
    }

    // No history read for the network (no provider): the snapshots alone, approximate; nothing
    // before the first one.
    const flat = await history();
    expect(flat.rebuilt).toMatchObject({ approximate: ['Ethereum'], loading: [], before: null });
    expect(flat.points.every((p) => Date.parse(p.ts) >= Date.parse('2026-04-01T00:00:00Z'))).toBe(true);
    // History still loading: the snapshots alone too, and said so.
    await queryAsOwner(
      owner,
      `INSERT INTO history_sync (tenant_id, wallet_id, chain_id, source, state, complete) VALUES ($1, $2, $3, 'test', '', false)`,
      [tenant, wallet.id, ETHEREUM],
    );
    const loading = await history();
    expect(loading.rebuilt).toMatchObject({ approximate: [], loading: ['Ethereum'] });

    await queryAsOwner(owner, `UPDATE history_sync SET complete = true WHERE wallet_id = $1 AND chain_id = $2`, [
      wallet.id,
      ETHEREUM,
    ]);
    const rebuilt = await history();
    expect(rebuilt.rebuilt.loading).toEqual([]);
    // Every movement explains the balance: nothing approximate.
    expect(rebuilt.rebuilt.approximate).toEqual([]);
    expect(Date.parse(rebuilt.rebuilt.before ?? '')).toBeGreaterThanOrEqual(Date.parse('2026-04-01T00:00:00Z'));
    const at = (iso: string): string | undefined =>
      rebuilt.points.find((p) => Date.parse(p.ts) >= Date.parse(iso))?.totalUsd;
    // Before the first transaction: nothing; after the 2 USDC received: 2 USD; after the swap: 0.5 USDC + 0.499958 ETH.
    // (Later points depend on prices other test files add: the price table is global.)
    expect(rebuilt.points[0]?.totalUsd).toBe('0');
    expect(at('2026-02-15T00:00:00Z')).toBe('2');
    expect(at('2026-03-15T00:00:00Z')).toBe('1000.42');

    // An earlier reading that missed the ETH (a provider skipping an address type) becomes the
    // first snapshot: once the history has read past the latest snapshot, that one anchors the
    // past and the wrong reading no longer shows as a jump.
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshot_runs (tenant_id, wallet_id, ts, covered) VALUES ($1, $2, '2026-03-20T00:00:00Z', $3)`,
      [tenant, wallet.id, [ETHEREUM]],
    );
    await queryAsOwner(
      owner,
      `INSERT INTO balance_snapshots (tenant_id, wallet_id, asset_id, ts, raw, decimals, source)
       VALUES ($1, $2, $3, '2026-03-20T00:00:00Z', '500000', 6, 'test')`,
      [tenant, wallet.id, USDC],
    );
    const wrong = await history();
    expect(wrong.points.find((p) => Date.parse(p.ts) >= Date.parse('2026-03-21T00:00:00Z'))?.totalUsd).toBe('0.5');
    await queryAsOwner(owner, `UPDATE history_sync SET synced_at = '2026-04-02T00:00:00Z' WHERE wallet_id = $1`, [
      wallet.id,
    ]);
    const anchored = await history();
    expect(anchored.rebuilt.approximate).toEqual([]);
    expect(anchored.points.find((p) => Date.parse(p.ts) >= Date.parse('2026-03-21T00:00:00Z'))?.totalUsd).toBe(
      '1000.42',
    );
  });
});

const STEEM = 'steem:00000000000000000000000000000000';
const STEEM_NATIVE = `${STEEM}/slip44:135`;

/** A transaction of any kind with one incoming movement; `ts` is SQL (e.g. `now() - interval '1 day'`). */
async function incoming(
  chain: string,
  hash: string,
  ts: string,
  kind: string,
  from: string | null,
  asset: string,
  delta: string,
): Promise<void> {
  const owner = inject('ownerUrl');
  await queryAsOwner(
    owner,
    `INSERT INTO wallet_transactions (tenant_id, wallet_id, chain_id, hash, block_number, ts, status, kind, fee,
       fee_asset_id, counterparty, complete, source)
     VALUES ($1, $2, $3, $4, 1, ${ts}, 'success', $5, null, $6, $7, true, 'test')`,
    [tenant, wallet.id, chain, hash, kind, asset, from],
  );
  await queryAsOwner(
    owner,
    `INSERT INTO wallet_movements (tenant_id, wallet_id, chain_id, hash, asset_id, delta) VALUES ($1, $2, $3, $4, $5, $6)`,
    [tenant, wallet.id, chain, hash, asset, delta],
  );
}

describe('income', () => {
  it('sums staking rewards and delegation payouts at the price of their day, not content rewards nor transfers', async () => {
    const owner = inject('ownerUrl');
    await queryAsOwner(
      owner,
      `INSERT INTO assets (id, chain_id, symbol, name, decimals, spam, source)
       VALUES ($1, $2, 'STEEM', 'Steem', 3, false, 'test') ON CONFLICT (id) DO NOTHING`,
      [STEEM_NATIVE, STEEM],
    );
    await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '0.2', 'test')`, [
      STEEM_NATIVE,
    ]);
    await incoming(ETHEREUM, 'virtual-interest-2026-11-20', `'2026-11-20T12:00:00Z'`, 'reward', null, USDC, '3000000');
    await incoming(ETHEREUM, 'virtual-curation-2026-11-21', `'2026-11-21T12:00:00Z'`, 'reward', null, USDC, '5000000');
    // A delegation service's payouts are rewards (the history tells them by memo); plain transfers are not income.
    await incoming(
      STEEM,
      'virtual-delegation-payout',
      `now() - interval '29 days'`,
      'reward',
      'cur8',
      STEEM_NATIVE,
      '10000',
    );
    await incoming(STEEM, 'fund-1', `now() - interval '2 days'`, 'receive', 'cur8', STEEM_NATIVE, '50000');
    // Every transaction is listed, rewards too (the user's choice of 2026-12-03), each with its reward.
    const all = await activity('?spam=show&includeDust=true');
    const listed = new Map(all.items.map((i) => [i.hash, i]));
    expect(listed.get('virtual-interest-2026-11-20')).toMatchObject({ kind: 'reward', reward: 'interest' });
    expect(listed.get('virtual-curation-2026-11-21')).toMatchObject({ kind: 'reward', reward: 'curation' });
    expect(listed.get('fund-1')).toMatchObject({ kind: 'receive', reward: null, counterparty: 'cur8' });
    const response = await alice.client.get(`${base()}/earn?range=all`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const earn = response.body as EarnResponse;
    expect(earn.totalUsd).toBe('5');
    expect(earn.sources).toEqual([
      {
        mechanism: 'lending',
        chainId: ETHEREUM,
        chainName: 'Ethereum',
        type: 'interest',
        counterparty: null,
        amounts: [{ assetId: USDC, symbol: 'USDC', amount: '3' }],
        valueUsd: '3',
      },
      {
        mechanism: 'delegation',
        chainId: STEEM,
        chainName: 'Steem',
        type: 'delegation',
        counterparty: 'cur8',
        amounts: [{ assetId: STEEM_NATIVE, symbol: 'STEEM', amount: '10' }],
        valueUsd: '2',
      },
    ]);
  });
});

describe('positions', () => {
  it('lists the stored positions, power shown in SP and valued at today’s price', async () => {
    const owner = inject('ownerUrl');
    const steem = STEEM;
    const power = `${steem}/nai:000000037`;
    for (const [asset, usd] of [
      [power, '0.0001'],
      [`${steem}/slip44:135`, '0.2'],
    ] as const) {
      await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), $2, 'test')`, [
        asset,
        usd,
      ]);
    }
    const data = {
      lines: [{ role: 'staked', assetId: power, raw: '2000000000', decimals: 6 }],
      entries: [
        { name: 'bob', assetId: power, raw: '1000000000', decimals: 6 },
        { name: 'cur8', assetId: power, raw: '1000000000', decimals: 6 },
      ],
      next: null,
    };
    await queryAsOwner(
      owner,
      `INSERT INTO positions (tenant_id, wallet_id, chain_id, key, kind, protocol, label, data, source)
       VALUES ($1, $2, $3, 'power', 'staking', 'steem-power', 'Steem Power', $4, 'test')`,
      [tenant, wallet.id, steem, JSON.stringify(data)],
    );
    // The chain's own base yield of Power (graphene-staking source).
    await queryAsOwner(
      owner,
      `INSERT INTO yield_pools (pool_id, chain_id, project, symbol, underlying, tvl_usd, apy, stablecoin, il_risk, source)
       VALUES ('steem-power', $1, 'steem-power', 'STEEM', $2, 0, 2.5, false, false, 'test')`,
      [steem, [power, `${steem}/slip44:135`]],
    );
    const response = await alice.client.get(`${base()}/positions`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const [position] = (response.body as PositionsResponse).positions;
    expect(position).toMatchObject({ label: 'Steem Power', chainName: 'Steem', walletLabel: 'Public' });
    expect(position?.lines).toEqual([
      { role: 'staked', assetId: power, symbol: 'SP', amount: '1', valueUsd: '0.2', apy: '2.5' },
    ]);
    // The position shows the base yield; the total adds cur8's 24,333% on $0.10 of the $0.20 owned.
    expect(position).toMatchObject({ valueUsd: '0.2', apy: '2.5' });
    expect((response.body as PositionsResponse).summary).toEqual({ valueUsd: '0.2', ratedUsd: '0.2', apy: '12169.17' });
    expect(position?.entries[0]).toMatchObject({ name: 'bob', amount: '0.5', symbol: 'SP', apr: null });
    // cur8 paid $2 in the last 30 days on $0.10 delegated: 2 × 365 / 30 / 0.1.
    expect(position?.entries[1]).toMatchObject({ name: 'cur8', valueUsd: '0.1', apr: '24333.33' });
    const bob = await setupAccount(t.app, 'Bob positions');
    const foreign = await bob.client.get(`${base()}/positions`);
    expect(errorCode(foreign)).toBe('NOT_FOUND');
  });

  it("rates a TON position by its pools' own rates, weighted by what is in each", async () => {
    const owner = inject('ownerUrl');
    const ton = 'ton:-239/slip44:607';
    await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '2', 'test')`, [ton]);
    const data = {
      lines: [{ role: 'staked', assetId: ton, raw: '400000000000', decimals: 9 }],
      entries: [
        { name: 'Pool A', assetId: ton, raw: '300000000000', decimals: 9, apr: '4' },
        { name: 'Pool B', assetId: ton, raw: '100000000000', decimals: 9, apr: '8' },
      ],
      next: null,
    };
    await queryAsOwner(
      owner,
      `INSERT INTO positions (tenant_id, wallet_id, chain_id, key, kind, protocol, label, data, source)
       VALUES ($1, $2, 'ton:-239', 'staking', 'staking', 'ton-staking', 'TON staking', $3, 'test')`,
      [tenant, wallet.id, JSON.stringify(data)],
    );
    const { positions } = (await alice.client.get(`${base()}/positions`)).body as PositionsResponse;
    const position = positions.find((p) => p.protocol === 'ton-staking');
    expect(position?.entries.map((e) => e.apr)).toEqual(['4', '8']);
    // (300 × 4 + 100 × 8) / 400.
    expect(position).toMatchObject({ apy: '5' });
    expect(position?.lines[0]?.apy).toBe('5');
  });

  it('takes the rates the source gives before those of the pools: a loan on Kamino', async () => {
    const owner = inject('ownerUrl');
    const solana = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    const sol = `${solana}/slip44:501`;
    await queryAsOwner(owner, `INSERT INTO prices (asset_id, ts, usd, source) VALUES ($1, now(), '100', 'test')`, [
      sol,
    ]);
    const data = {
      lines: [
        { role: 'supplied', assetId: sol, raw: '2000000000', decimals: 9, apr: '3.66' },
        { role: 'borrowed', assetId: sol, raw: '1000000000', decimals: 9, apr: '4.88' },
      ],
      entries: [],
      next: null,
    };
    const insert = (key: string, value: object) =>
      queryAsOwner(
        owner,
        `INSERT INTO positions (tenant_id, wallet_id, chain_id, key, kind, protocol, label, data, source)
         VALUES ($1, $2, $3, $4, 'lending', 'kamino-lend', 'Kamino Lend', $5, 'test')`,
        [tenant, wallet.id, solana, key, JSON.stringify(value)],
      );
    await insert('given', { ...data, apr: '-0.5' });
    await insert('computed', data);
    const { positions } = (await alice.client.get(`${base()}/positions`)).body as PositionsResponse;
    const [computed, given] = ['computed', 'given'].map((key) => positions.find((p) => p.key === key));
    expect(given?.lines.map((l) => l.apy)).toEqual(['3.66', '4.88']);
    expect(given).toMatchObject({ valueUsd: '100', apy: '-0.5' });
    // (200 × 3.66 − 100 × 4.88) / 100.
    expect(computed).toMatchObject({ valueUsd: '100', apy: '2.44' });
  });

  it('suggests where the coins held could earn, to members only', async () => {
    const response = await alice.client.get(`${base()}/earn/suggestions?walletId=${wallet.id}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(Array.isArray((response.body as { suggestions: unknown[] }).suggestions)).toBe(true);
    const bob = await setupAccount(t.app, 'Bob suggestions');
    expect(errorCode(await bob.client.get(`${base()}/earn/suggestions`))).toBe('NOT_FOUND');
  });

  it('explores the best pools of a kind of coin, to members only, refusing unknown kinds', async () => {
    const response = await alice.client.get(`${base()}/earn/explore?kind=ethereum&risk=established`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as ExploreResponse;
    expect(body.kind).toBe('ethereum');
    expect(Array.isArray(body.pools) && Array.isArray(body.networks) && Array.isArray(body.campaigns)).toBe(true);
    expect(errorCode(await alice.client.get(`${base()}/earn/explore?kind=dogecoin`))).toBe('INVALID_INPUT');
    const bob = await setupAccount(t.app, 'Bob explore');
    expect(errorCode(await bob.client.get(`${base()}/earn/explore`))).toBe('NOT_FOUND');
  });

  it('lets owners trust or hide a protocol for the ideas, and forget the choice', async () => {
    const url = `${base()}/earn/protocol-preferences`;
    expect((await alice.client.put(`${url}/aave-v3`, { choice: 'hidden' })).status).toBe(200);
    expect((await alice.client.put(`${url}/ether.fi-stake`, { choice: 'trusted' })).status).toBe(200);
    expect((await alice.client.put(`${url}/aave-v3`, { choice: 'trusted' })).status).toBe(200);
    const listed = await alice.client.get(url);
    expect(listed.body).toEqual({
      preferences: [
        { protocol: 'aave-v3', name: 'Aave V3', choice: 'trusted' },
        { protocol: 'ether.fi-stake', name: 'ether.fi', choice: 'trusted' },
      ],
    });
    expect((await alice.client.delete(`${url}/aave-v3`)).status).toBe(200);
    expect(errorCode(await alice.client.delete(`${url}/aave-v3`))).toBe('NOT_FOUND');
    expect(errorCode(await alice.client.put(`${url}/Not%20A%20Slug`, { choice: 'hidden' }))).toBe('INVALID_INPUT');
    const bob = await setupAccount(t.app, 'Bob protocols');
    expect(errorCode(await bob.client.put(`${url}/lido`, { choice: 'hidden' }))).toBe('NOT_FOUND');
  });
});

describe('network fees', () => {
  it('sums the fees the wallet paid at the price of their day, per network and month, to members only', async () => {
    const owner = inject('ownerUrl');
    // Daily ETH prices just before the two transactions that paid a fee (0.000021 ETH each).
    await queryAsOwner(
      owner,
      `INSERT INTO prices (asset_id, ts, usd, source) VALUES
         ($1, '2026-02-28T12:00:00Z', '2000', 'test'), ($1, '2025-09-30T12:00:00Z', '1000', 'test')
       ON CONFLICT DO NOTHING`,
      [ETH],
    );
    const response = await alice.client.get(`${base()}/analytics/fees`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as FeesResponse;
    expect(body).toMatchObject({
      totalUsd: '0.063',
      transactions: 2,
      failed: { valueUsd: '0', transactions: 0 },
      unpriced: 0,
      since: '2025-10-01T00:00:00.000Z',
    });
    expect(body.networks).toEqual([
      { chainId: ETHEREUM, name: 'Ethereum', valueUsd: '0.063', share: '100', transactions: 2 },
    ]);
    expect(body.months[0]).toEqual({ month: '2025-10', valueUsd: '0.021' });
    expect(body.months.find((m) => m.month === '2026-03')).toEqual({ month: '2026-03', valueUsd: '0.042' });
    const one = await alice.client.get(`${base()}/analytics/fees?walletId=${wallet.id}`);
    expect((one.body as FeesResponse).totalUsd).toBe('0.063');
    const unknown = await alice.client.get(`${base()}/analytics/fees?walletId=00000000-0000-4000-8000-000000000000`);
    expect(errorCode(unknown)).toBe('NOT_FOUND');
    const bob = await setupAccount(t.app, 'Bob fees');
    expect(errorCode(await bob.client.get(`${base()}/analytics/fees`))).toBe('NOT_FOUND');
  });
});
