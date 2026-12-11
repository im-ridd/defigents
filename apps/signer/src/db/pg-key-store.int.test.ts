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
});
