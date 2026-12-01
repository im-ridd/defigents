import type { ActivityResponse, WalletSummary } from '@defigents/api-contract';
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

  it('hides transactions from others that brought only spam, unknown unpriced tokens or dust, unless asked', async () => {
    const all = await activity('?includeSpam=true');
    expect(all.items.map((i) => i.hash)).toEqual(['0x03', '0x02', '0x01', '0x00', '0x0a', '0x0b']);
    expect(all.items[2]?.movements[0]?.spam).toBe(true);
  });

  it('pages with a cursor', async () => {
    const first = await activity('?limit=1');
    expect(first.items.map((i) => i.hash)).toEqual(['0x03']);
    const second = await activity(`?limit=1&before=${first.next ?? ''}`);
    expect(second.items.map((i) => i.hash)).toEqual(['0x02']);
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
