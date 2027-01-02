import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE } from '../../test/fixtures.ts';
import type { Ticket } from '../deposits/tickets.ts';
import { KeyExistsError, WalletNotFoundError } from '../errors.ts';
import { EnvelopeError } from '../keys/index.ts';
import { createVault } from '../vault/vault.ts';
import { createPgKeyStore, type PgKeyStore } from './pg-key-store.ts';

let owner: pg.Client;
let store: PgKeyStore;

/** A workspace with one pending managed wallet, written as the owner (the signer role cannot). */
async function newWallet(): Promise<{ tenantId: string; walletId: string }> {
  const tenantId = randomUUID();
  const walletId = randomUUID();
  await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [tenantId, 'signer test']);
  await owner.query(
    `INSERT INTO managed_wallets (id, tenant_id, name, goal, origin) VALUES ($1, $2, 'Test', 'other', 'created')`,
    [walletId, tenantId],
  );
  return { tenantId, walletId };
}

beforeAll(async () => {
  owner = new pg.Client({ connectionString: inject('ownerUrl') });
  await owner.connect();
  store = createPgKeyStore(inject('signerUrl'));
});

afterAll(async () => {
  await store.close();
  await owner.end();
});

describe('the signer key store on PostgreSQL', () => {
  it('runs the whole vault through the signer role', async () => {
    const vault = createVault({ store, kdf: LIGHT_KDF });
    expect(await vault.state()).toBe('uninitialized');
    await vault.initialize(PASSPHRASE);
    expect(await store.createPlatform({ salt: 's', kdf: LIGHT_KDF, checkValue: 'c' })).toBe(false);

    const first = await newWallet();
    const second = await newWallet();
    const created = await vault.createWallet(first);
    await vault.importWallet(second, ABANDON);
    await expect(vault.importWallet(second, ABANDON)).rejects.toBeInstanceOf(KeyExistsError);
    await expect(vault.createWallet({ tenantId: second.tenantId, walletId: first.walletId })).rejects.toBeInstanceOf(
      WalletNotFoundError,
    );
    await expect(vault.createWallet({ tenantId: first.tenantId, walletId: 'not-a-uuid' })).rejects.toBeInstanceOf(
      WalletNotFoundError,
    );

    const { phrase, confirmPositions } = await vault.deposits.createPhrase();
    expect(await vault.changePassphrase(PASSPHRASE, 'the next platform passphrase')).toBe(3);
    vault.lock();
    const restarted = createVault({ store, kdf: LIGHT_KDF });
    expect(await restarted.state()).toBe('locked');
    await restarted.unlock('the next platform passphrase');
    expect(await restarted.exportWallet(first)).toBe(created.phrase);
    expect(await restarted.exportWallet(second)).toBe(ABANDON);
    const answers = confirmPositions.map((position) => ({ position, word: phrase.split(' ')[position - 1] ?? '' }));
    expect(await restarted.deposits.confirmPhrase(answers)).toBe(true);
  });

  it('refuses stored key derivation parameters that are too weak', async () => {
    await owner.query(`UPDATE signer_platform SET kdf = jsonb_set(kdf, '{memoryKiB}', '1024')`);
    await expect(store.readPlatform()).rejects.toBeInstanceOf(EnvelopeError);
    await owner.query(`UPDATE signer_platform SET kdf = jsonb_set(kdf, '{memoryKiB}', '19456')`);
  });

  it('reads what signing checks through the signer role: state, pauses, other wallets, usable book', async () => {
    const ref = await newWallet();
    const other = randomUUID();
    await owner.query(
      `INSERT INTO managed_wallets (id, tenant_id, name, goal, origin, state, evm_address, confirmed_at)
       VALUES ($1, $2, 'Other', 'other', 'imported', 'active', '0x00000000000000000000000000000000000000aa', now())`,
      [other, ref.tenantId],
    );
    expect((await store.signingContext(ref, 'eip155')).wallet).toBe('unavailable');
    await owner.query(
      `UPDATE managed_wallets SET state = 'active', evm_address = '0x00000000000000000000000000000000000000bb',
       confirmed_at = now() WHERE id = $1`,
      [ref.walletId],
    );
    // Agents not turned on yet: nothing is signed.
    expect((await store.signingContext(ref, 'eip155')).wallet).toBe('paused');
    await owner.query('INSERT INTO agents_activations (tenant_id, notice_version) VALUES ($1, 1)', [ref.tenantId]);
    await owner.query(
      `INSERT INTO withdrawal_addresses (tenant_id, family, address, label) VALUES ($1, 'eip155', '0xaaa', 'Waiting')`,
      [ref.tenantId],
    );
    await owner.query(
      `INSERT INTO withdrawal_addresses (tenant_id, family, address, label) VALUES ($1, 'eip155', '0xbbb', 'Ready')`,
      [ref.tenantId],
    );
    await owner.query(
      `UPDATE withdrawal_addresses SET active_from = now() - interval '1 hour' WHERE address = '0xbbb'`,
    );
    expect(await store.signingContext(ref, 'eip155')).toEqual({
      wallet: 'ready',
      otherWallets: [other],
      book: ['0xbbb'],
    });
    expect((await store.signingContext(ref, 'solana')).book).toEqual([]);
    await owner.query('UPDATE agents_activations SET paused_at = now() WHERE tenant_id = $1', [ref.tenantId]);
    expect((await store.signingContext(ref, 'eip155')).wallet).toBe('paused');
  });

  it('keeps a trading key waiting until it is confirmed, and lists the earlier ones newest first', async () => {
    const ref = await newWallet();
    const venue = { ...ref, venue: 'venue:pacifica', network: 'mainnet' as const };
    const key = (address: string) => ({ address, dek: 'd', secret: 's' });
    const [first, second] = [`first-${ref.walletId}`, `second-${ref.walletId}`];
    await store.replaceVenueKey(venue, key(first), 'pending');
    expect(await store.readVenueKey(venue)).toBeUndefined();
    expect(await store.confirmVenueKey(venue, second)).toBe(false);
    expect(await store.confirmVenueKey(venue, first)).toBe(true);
    expect(await store.confirmVenueKey(venue, first)).toBe(true);
    expect(await store.readVenueKey(venue)).toEqual(key(first));
    await store.replaceVenueKey(venue, key(second), 'pending');
    expect(await store.readVenueKey(venue)).toBeUndefined();
    expect(await store.confirmVenueKey(venue, first)).toBe(false);
    expect(await store.venueKeyAddresses(venue, 5)).toEqual([second, first]);
    expect(await store.venueKeyAddresses(venue, 1)).toEqual([second]);
    expect(await store.venueKeyAddresses({ ...venue, venue: 'venue:hyperliquid' }, 5)).toEqual([]);
    // Not sealed for real: a change of passphrase in the next tests could not open them.
    await owner.query('DELETE FROM venue_keys WHERE managed_wallet_id = $1', [ref.walletId]);
  });

  it('signs on a venue through the signer role: trading keys, mandates, usage and nonces', async () => {
    const ref = await newWallet();
    await owner.query(
      `UPDATE managed_wallets SET state = 'active', evm_address = $2, confirmed_at = now() WHERE id = $1`,
      [ref.walletId, '0x9858effd232b4033e47d90003d41ec34ecaeda94'],
    );
    await owner.query('INSERT INTO agents_activations (tenant_id, notice_version) VALUES ($1, 1)', [ref.tenantId]);
    const vault = createVault({ store, kdf: LIGHT_KDF });
    await vault.unlock('the next platform passphrase');
    await vault.importWallet(ref, ABANDON);
    const venue = { ...ref, venue: 'venue:hyperliquid', network: 'mainnet' as const };
    const first = await vault.venues.approveAgent(venue);
    const second = await vault.venues.approveAgent(venue);
    const { rows: keys } = await owner.query<{ address: string; state: string }>(
      'SELECT address, state FROM venue_keys WHERE managed_wallet_id = $1 ORDER BY created_at, state',
      [ref.walletId],
    );
    expect(keys.map((k) => k.state).sort((a, b) => a.localeCompare(b))).toEqual(['active', 'replaced']);
    expect(keys.find((k) => k.state === 'active')?.address).toBe(second.agentAddress);
    expect(second.actions[0]?.nonce).toBeGreaterThan(first.actions[0]?.nonce ?? Number.NaN);

    const { rows: mandates } = await owner.query<{ id: string }>(
      `INSERT INTO trade_mandates (tenant_id, managed_wallet_id, venue, network, markets, sides,
         max_order_notional, max_total_notional, max_leverage, expires_at)
       VALUES ($1, $2, 'venue:hyperliquid', 'mainnet', $3, ARRAY['buy'], 300, 500, 3, now() + interval '1 hour')
       RETURNING id`,
      [
        ref.tenantId,
        ref.walletId,
        JSON.stringify([{ asset: 'venue:hyperliquid/perp:BTC', venueRef: '0', maxBuyPrice: null, minSellPrice: null }]),
      ],
    );
    const mandateId = mandates[0]?.id ?? '';
    expect(await store.readMandate(mandateId)).toMatchObject({ maxOrderNotional: '300', maxTotalNotional: '500' });
    expect(await store.readMandate('not-a-uuid')).toBeUndefined();
    const order = (size: string) =>
      vault.venues.order({
        ...venue,
        mandateId,
        expiresAfter: null,
        action: {
          type: 'order',
          grouping: 'na',
          orders: [
            { a: 0, b: true, p: '100000', s: size, r: false, t: { limit: { tif: 'Ioc' } }, c: `0x${'2'.repeat(32)}` },
          ],
        },
      });
    const signed = await order('0.003');
    expect((await order('0.002')).nonce).toBeGreaterThan(signed.nonce);
    await expect(order('0.0001')).rejects.toThrow(/total-exceeded/u);
    expect(await store.signedSoFar(venue, mandateId, new Date())).toEqual({
      mandate: 500n * 10n ** 18n,
      mandateSold: 0n,
      walletDay: 500n * 10n ** 18n,
      walletMinute: 2,
    });
    expect(await store.signedSoFar(venue, null, new Date(Date.now() + 2 * 86_400_000))).toEqual({
      mandate: 0n,
      mandateSold: 0n,
      walletDay: 0n,
      walletMinute: 0,
    });

    // A mandate whose markets do not read as expected covers nothing.
    await owner.query(`UPDATE trade_mandates SET markets = '[{"asset": 1}]' WHERE id = $1`, [mandateId]);
    expect(await store.readMandate(mandateId)).toBeUndefined();

    // The passphrase change seals the trading keys again too, all or nothing.
    expect(await vault.changePassphrase('the next platform passphrase', 'a third platform passphrase')).toBeGreaterThan(
      2,
    );
    vault.lock();
    await vault.unlock('a third platform passphrase');
    const cancel = await vault.venues.cancel({ ...venue, action: { type: 'scheduleCancel' }, expiresAfter: null });
    expect(cancel.signer).toBe(second.agentAddress);
    await vault.venues.classTransfer({ ...venue, amount: '5', toPerp: true });
    const { rows: purposes } = await owner.query<{ purpose: string; n: number }>(
      `SELECT purpose, count(*)::int AS n FROM venue_signatures WHERE managed_wallet_id = $1 GROUP BY purpose ORDER BY purpose`,
      [ref.walletId],
    );
    expect(purposes).toEqual([
      { purpose: 'venue-agent', n: 2 },
      { purpose: 'venue-cancel', n: 1 },
      { purpose: 'venue-order', n: 2 },
      { purpose: 'venue-transfer', n: 1 },
    ]);
  });

  it('reads swap mandates and the newest prices, and keeps what each swap sold (Agents 3-8a)', async () => {
    const ref = await newWallet();
    const usdc = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
    const eth = 'eip155:42161/slip44:60';
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO trade_mandates (tenant_id, managed_wallet_id, kind, venue, network, sell_asset, buy_asset,
         max_sell, min_buy, reduce_only, expires_at)
       VALUES ($1, $2, 'swap', 'eip155:42161', 'mainnet', $3, $4, 300000000, 90000000000000000, true,
         now() + interval '10 minutes')
       RETURNING id`,
      [ref.tenantId, ref.walletId, usdc, eth],
    );
    const mandateId = rows[0]?.id ?? '';
    expect(await store.readMandate(mandateId)).toMatchObject({
      kind: 'swap',
      chain: 'eip155:42161',
      network: 'mainnet',
      sellAsset: usdc,
      buyAsset: eth,
      maxSell: 300_000_000n,
      minBuy: 90_000_000_000_000_000n,
      exit: true,
    });
    // A swap mandate that is not one in the table's terms is refused by the table itself.
    await expect(
      owner.query(
        `INSERT INTO trade_mandates (tenant_id, managed_wallet_id, kind, venue, network, sell_asset, buy_asset,
           max_sell, min_buy, expires_at)
         VALUES ($1, $2, 'swap', 'eip155:42161', 'testnet', $3, $4, 1, 1, now())`,
        [ref.tenantId, ref.walletId, usdc, eth],
      ),
    ).rejects.toThrow(/trade_mandates_swap/u);

    await owner.query(
      `INSERT INTO assets (id, chain_id, symbol, decimals, spam, source) VALUES ($1, 'eip155:42161', 'USDC', 6, false, 'test')
       ON CONFLICT (id) DO UPDATE SET decimals = 6, spam = false`,
      [usdc],
    );
    await owner.query(
      `INSERT INTO latest_prices (asset_id, ts, usd, source) VALUES ($1, now(), 0.9998, 'test'), ($2, now(), 3000.5, 'test')
       ON CONFLICT (asset_id) DO UPDATE SET ts = EXCLUDED.ts, usd = EXCLUDED.usd`,
      [usdc, eth],
    );
    const prices = await store.latestPrices([
      usdc,
      eth,
      'eip155:42161/erc20:0x0000000000000000000000000000000000000001',
    ]);
    expect([...prices.keys()].sort((a, b) => a.localeCompare(b))).toEqual(
      [usdc, eth].sort((a, b) => a.localeCompare(b)),
    );
    expect(prices.get(usdc)).toMatchObject({ usd: '0.9998', decimals: 6, spam: false });
    expect(prices.get(eth)).toMatchObject({ usd: '3000.5' });

    const at = new Date();
    const swapRef = { ...ref, venue: 'eip155:42161', network: 'mainnet' as const };
    for (const purpose of ['approve', 'swap'] as const) {
      await store.recordSignature({
        ref: swapRef,
        purpose,
        mandateId,
        opening: purpose === 'swap' ? 1 : 0,
        notional: purpose === 'swap' ? 100n * 10n ** 18n : 0n,
        amount: purpose === 'swap' ? 100_000_000n : 0n,
        at,
      });
    }
    expect(await store.signedSoFar(ref, mandateId, new Date(at.getTime() + 1000))).toEqual({
      mandate: 100n * 10n ** 18n,
      mandateSold: 100_000_000n,
      walletDay: 100n * 10n ** 18n,
      walletMinute: 1,
    });
  });
});

const NOW = new Date(Date.UTC(2026, 11, 29, 12));
const KEY = { dek: 'sealed-dek', secret: 'sealed-secret' };

let signer: pg.Client;
let tenantId: string;

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: randomUUID(),
  tenantId,
  keyIndex: 1,
  chain: 'eip155:42161',
  sellAsset: 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831',
  buyAsset: 'eip155:42161/slip44:60',
  sellAmount: 100_000_000n,
  // More than a double can hold.
  minBuy: 123_456_789_012_345_678_901_234n,
  recipient: '0x1111111111111111111111111111111111111111',
  refundTo: '0x2222222222222222222222222222222222222222',
  feeBps: 0,
  feeTo: null,
  repayBps: 0,
  depositAddress: '0x3333333333333333333333333333333333333333',
  value: 100_500_000_000_000_000_000n,
  expiresAt: new Date(NOW.getTime() + 3_600_000),
  ...over,
});

describe('the tickets of the deposit addresses on PostgreSQL', () => {
  beforeAll(async () => {
    signer = new pg.Client({ connectionString: inject('signerUrl') });
    await signer.connect();
    tenantId = randomUUID();
    await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [tenantId, 'tickets test']);
    await owner.query('DELETE FROM swap_deposit_phrase');
  });

  afterAll(() => signer.end());

  it('replaces the phrase until it is confirmed, and numbers its accounts from 1', async () => {
    const { tickets } = store;
    expect(await tickets.readPhrase()).toBeUndefined();
    await expect(tickets.nextKeyIndex()).rejects.toThrow();
    expect(await tickets.savePhrase({ dek: 'old', secret: 'old' })).toBe(true);
    expect(await tickets.savePhrase(KEY)).toBe(true);
    await tickets.confirmPhrase(NOW);
    expect(await tickets.savePhrase({ dek: 'new', secret: 'new' })).toBe(false);
    await tickets.setPaused(NOW);
    expect(await tickets.readPhrase()).toEqual({ ...KEY, confirmedAt: NOW, pausedAt: NOW });
    await tickets.setPaused(null);
    expect((await tickets.readPhrase())?.pausedAt).toBeNull();
    expect([await tickets.nextKeyIndex(), await tickets.nextKeyIndex()]).toEqual([1, 2]);
  });

  it('gives a ticket and its signatures back exactly, and counts each ticket once', async () => {
    const { tickets } = store;
    const first = ticket();
    const second = ticket({ keyIndex: 2, value: 7n * 10n ** 18n });
    await tickets.insertTicket(first);
    await tickets.insertTicket(second);
    expect(await tickets.readTicket(first.id)).toEqual(first);
    expect(await tickets.readTicket(randomUUID())).toBeUndefined();
    await expect(tickets.insertTicket(ticket({ keyIndex: 2 }))).rejects.toThrow();

    const swap = { ticketId: first.id, purpose: 'swap', amount: 5n, gasValue: 0n, slot: '0', hash: '0xa', at: NOW };
    const gas = { ...swap, purpose: 'gas', gasValue: 1_500_000_000_000_000_000n } as const;
    const fund = { ...swap, purpose: 'fund', gasValue: 4n * 10n ** 18n } as const;
    const account = { ...swap, purpose: 'account', gasValue: 3n * 10n ** 17n } as const;
    const swaps = [
      { ...swap, purpose: 'swap' },
      { ...swap, purpose: 'swap', slot: '1' },
    ] as const;
    const signatures = [...swaps, gas, fund, account];
    for (const signature of signatures) await tickets.recordSignature(signature);
    expect(await tickets.signaturesOf(first.id)).toEqual(signatures);
    const before = new Date(NOW.getTime() - 1);
    expect(await tickets.signedSince(before)).toEqual({
      swapped: first.value,
      gas: gas.gasValue + account.gasValue,
      funded: fund.gasValue,
    });
    expect(await tickets.signedSince(NOW)).toEqual({ swapped: 0n, gas: 0n, funded: 0n });
  });

  it('takes a part for the operator only with its address, and never over ten percent', async () => {
    const feeTo = '0x4444444444444444444444444444444444444444';
    const wrong = [
      { feeBps: 1001, feeTo },
      { feeBps: 100, feeTo: null },
      { feeBps: 0, feeTo },
    ];
    for (const terms of wrong) {
      const refused = store.tickets.insertTicket(ticket({ keyIndex: 3, ...terms }));
      await expect(refused).rejects.toThrow(/swap_tickets_fee/u);
    }
    const whole = ticket({ keyIndex: 3, feeBps: 1000, feeTo });
    await store.tickets.insertTicket(whole);
    expect(await store.tickets.readTicket(whole.id)).toEqual(whole);
  });

  it('keeps the gas that goes back apart, within the same ten percent', async () => {
    const feeTo = '0x4444444444444444444444444444444444444444';
    for (const terms of [{ feeBps: 951, feeTo, repayBps: 50 }, { repayBps: -1 }]) {
      const refused = store.tickets.insertTicket(ticket({ keyIndex: 4, ...terms }));
      await expect(refused).rejects.toThrow(/swap_tickets_repay/u);
    }
    const both = ticket({ keyIndex: 4, feeBps: 950, feeTo, repayBps: 50 });
    await store.tickets.insertTicket(both);
    expect(await store.tickets.readTicket(both.id)).toEqual(both);
    const signature = {
      ticketId: both.id,
      purpose: 'repay',
      amount: 5n,
      gasValue: 0n,
      slot: '0',
      hash: '0xb',
      at: NOW,
    };
    await store.tickets.recordSignature({ ...signature, purpose: 'repay' });
    expect(await store.tickets.signaturesOf(both.id)).toEqual([signature]);
  });

  it.each([
    `UPDATE swap_tickets SET recipient = '0x9999999999999999999999999999999999999999'`,
    'DELETE FROM swap_tickets',
    'DELETE FROM swap_ticket_signatures',
    'UPDATE swap_ticket_signatures SET amount = 0',
    'DELETE FROM swap_deposit_phrase',
  ])('does not let even the signer do: %s', async (statement) => {
    await expect(signer.query(statement)).rejects.toThrow(/permission denied/u);
  });
});
