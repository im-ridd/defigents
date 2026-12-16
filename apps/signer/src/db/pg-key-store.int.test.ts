import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE } from '../../test/fixtures.ts';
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

    expect(await vault.changePassphrase(PASSPHRASE, 'the next platform passphrase')).toBe(2);
    vault.lock();
    const restarted = createVault({ store, kdf: LIGHT_KDF });
    expect(await restarted.state()).toBe('locked');
    await restarted.unlock('the next platform passphrase');
    expect(await restarted.exportWallet(first)).toBe(created.phrase);
    expect(await restarted.exportWallet(second)).toBe(ABANDON);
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
    expect(second.nonce).toBeGreaterThan(first.nonce);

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
      walletDay: 500n * 10n ** 18n,
      walletMinute: 2,
    });
    expect(await store.signedSoFar(venue, null, new Date(Date.now() + 2 * 86_400_000))).toEqual({
      mandate: 0n,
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
});
