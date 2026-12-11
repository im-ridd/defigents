import pg from 'pg';
import { z } from 'zod';
import { KeyExistsError, WalletNotFoundError } from '../errors.ts';
import { EnvelopeError, isAcceptableKdf } from '../keys/index.ts';
import type {
  KeyStore,
  PlatformRecord,
  SigningContext,
  SigningFamily,
  StoredKey,
  WalletRef,
} from '../vault/key-store.ts';

/**
 * The signer's tables (migrations 0095–0096) through its own role `defigents_signer`, which can reach
 * nothing else but the few columns it checks before signing (migration 0103). Plain SQL with bound
 * parameters: the signer imports no workspace package (ADR 0041, rare restarts).
 */

const kdfSchema = z.object({
  algorithm: z.literal('argon2id'),
  memoryKiB: z.number().int(),
  passes: z.number().int(),
  parallelism: z.number().int(),
});

/** SQLSTATE of PostgreSQL errors, also when the driver wraps them. */
function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function platformOf(row: { salt: string; kdf: unknown; check_value: string }): PlatformRecord {
  const parsed = kdfSchema.safeParse(row.kdf);
  if (!parsed.success || !isAcceptableKdf(parsed.data)) {
    throw new EnvelopeError('stored key derivation parameters are not acceptable');
  }
  return { salt: row.salt, kdf: parsed.data, checkValue: row.check_value };
}

export interface PgKeyStore extends KeyStore {
  close(): Promise<void>;
}

export function createPgKeyStore(connectionString: string): PgKeyStore {
  const pool = new pg.Pool({ connectionString, max: 3, application_name: 'defigents-signer' });

  return {
    async readPlatform() {
      const { rows } = await pool.query<{ salt: string; kdf: unknown; check_value: string }>(
        'SELECT salt, kdf, check_value FROM signer_platform',
      );
      const [row] = rows;
      return row ? platformOf(row) : undefined;
    },

    async createPlatform(record) {
      const { rowCount } = await pool.query(
        'INSERT INTO signer_platform (salt, kdf, check_value) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [record.salt, JSON.stringify(record.kdf), record.checkValue],
      );
      return rowCount === 1;
    },

    async insertKey(ref: WalletRef, key: StoredKey) {
      try {
        await pool.query('INSERT INTO managed_keys (tenant_id, wallet_id, dek, secret) VALUES ($1, $2, $3, $4)', [
          ref.tenantId,
          ref.walletId,
          key.dek,
          key.secret,
        ]);
      } catch (error) {
        const state = sqlState(error);
        if (state === '23503' || state === '22P02') {
          throw new WalletNotFoundError('no such wallet in this workspace', { cause: error });
        }
        if (state === '23505') throw new KeyExistsError('this wallet already has a key', { cause: error });
        throw error;
      }
    },

    async readKey(ref) {
      try {
        const { rows } = await pool.query<StoredKey>(
          'SELECT dek, secret FROM managed_keys WHERE tenant_id = $1 AND wallet_id = $2',
          [ref.tenantId, ref.walletId],
        );
        return rows[0];
      } catch (error) {
        // An id that is not a UUID cannot name a key.
        if (sqlState(error) === '22P02') return undefined;
        throw error;
      }
    },

    async rotatePlatform(record, rewrap) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // No key can be added meanwhile: it would stay sealed with the old platform key.
        await client.query('LOCK TABLE managed_keys IN EXCLUSIVE MODE');
        const { rows } = await client.query<{ tenant_id: string; wallet_id: string; dek: string }>(
          'SELECT tenant_id, wallet_id, dek FROM managed_keys',
        );
        for (const row of rows) {
          const dek = rewrap({ tenantId: row.tenant_id, walletId: row.wallet_id }, row.dek);
          await client.query(
            'UPDATE managed_keys SET dek = $1, updated_at = now() WHERE tenant_id = $2 AND wallet_id = $3',
            [dek, row.tenant_id, row.wallet_id],
          );
        }
        const updated = await client.query(
          'UPDATE signer_platform SET salt = $1, kdf = $2, check_value = $3, updated_at = now()',
          [record.salt, JSON.stringify(record.kdf), record.checkValue],
        );
        if (updated.rowCount !== 1) throw new Error('the platform key does not exist yet');
        await client.query('COMMIT');
        return rows.length;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async signingContext(ref: WalletRef, family: SigningFamily): Promise<SigningContext> {
      const { rows: wallets } = await pool.query<{ id: string; state: string; paused: boolean }>(
        `SELECT id, state, paused_at IS NOT NULL AS paused FROM managed_wallets WHERE tenant_id = $1`,
        [ref.tenantId],
      );
      const { rows: workspace } = await pool.query<{ paused: boolean }>(
        'SELECT paused_at IS NOT NULL AS paused FROM agents_activations WHERE tenant_id = $1',
        [ref.tenantId],
      );
      const { rows: book } = await pool.query<{ address: string }>(
        'SELECT address FROM withdrawal_addresses WHERE tenant_id = $1 AND family = $2 AND active_from <= now()',
        [ref.tenantId, family],
      );
      const own = wallets.find((w) => w.id === ref.walletId);
      const [activation] = workspace;
      let state: SigningContext['wallet'] = 'ready';
      if (own?.state !== 'active') state = 'unavailable';
      else if (own.paused || !activation || activation.paused) state = 'paused';
      return {
        wallet: state,
        otherWallets: wallets.filter((w) => w.id !== ref.walletId && w.state === 'active').map((w) => w.id),
        book: book.map((b) => b.address),
      };
    },

    close: () => pool.end(),
  };
}
