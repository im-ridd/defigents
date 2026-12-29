import pg from 'pg';
import { z } from 'zod';
import { KeyExistsError, WalletNotFoundError } from '../errors.ts';
import { EnvelopeError, isAcceptableKdf } from '../keys/index.ts';
import type { PriceRecord } from '../swaps/policy.ts';
import { createPgTicketStore, rewrapPhrase } from './pg-ticket-store.ts';
import { parseUnits, formatUnits } from '../venues/decimal.ts';
import type {
  KeyStore,
  PlatformRecord,
  SealedPlace,
  SigningContext,
  SigningFamily,
  StoredKey,
  StoredMandate,
  VenueRef,
  WalletRef,
} from '../vault/key-store.ts';

/**
 * The signer's tables (migrations 0095–0096, 0110, 0119) through its own role `defigents_signer`,
 * which can reach nothing else but the few columns it checks before signing (migrations 0103, 0110,
 * 0120: also the newest prices that value a swap). Plain SQL
 * with bound parameters: the signer imports no workspace package (ADR 0041, rare restarts).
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

const decimalText = z.string().refine((text) => parseUnits(text) !== undefined);

const ordersRow = z.object({
  id: z.string(),
  tenant_id: z.string(),
  managed_wallet_id: z.string(),
  kind: z.literal('orders'),
  venue: z.string(),
  network: z.string(),
  markets: z.array(
    z.object({
      asset: z.string(),
      venueRef: z.string(),
      maxBuyPrice: decimalText.nullable(),
      minSellPrice: decimalText.nullable(),
    }),
  ),
  sides: z.array(z.string()),
  max_order_notional: z.string(),
  max_total_notional: z.string(),
  max_leverage: z.number().int(),
  cross_margin: z.boolean(),
  reduce_only: z.boolean(),
  expires_at: z.date(),
  revoked_at: z.date().nullable(),
});

const baseUnits = z.string().regex(/^\d{1,78}$/u);

const swapRow = z.object({
  id: z.string(),
  tenant_id: z.string(),
  managed_wallet_id: z.string(),
  kind: z.literal('swap'),
  venue: z.string(),
  network: z.string(),
  sell_asset: z.string(),
  buy_asset: z.string(),
  max_sell: baseUnits,
  min_buy: baseUnits,
  reduce_only: z.boolean(),
  expires_at: z.date(),
  revoked_at: z.date().nullable(),
});

const mandateRow = z.discriminatedUnion('kind', [ordersRow, swapRow]);

/** A mandate row; one whose fields do not read as expected covers nothing. */
function mandateOf(row: unknown): StoredMandate | undefined {
  const parsed = mandateRow.safeParse(row);
  if (!parsed.success) return undefined;
  const m = parsed.data;
  const common = {
    id: m.id,
    tenantId: m.tenant_id,
    walletId: m.managed_wallet_id,
    network: m.network,
    expiresAt: m.expires_at,
    revokedAt: m.revoked_at,
  };
  if (m.kind === 'swap') {
    return {
      ...common,
      kind: 'swap',
      chain: m.venue,
      sellAsset: m.sell_asset,
      buyAsset: m.buy_asset,
      maxSell: BigInt(m.max_sell),
      minBuy: BigInt(m.min_buy),
      exit: m.reduce_only,
    };
  }
  return {
    ...common,
    kind: 'orders',
    venue: m.venue,
    markets: m.markets,
    sides: m.sides,
    // numeric(38,18) comes back with trailing zeros: the same value as a plain decimal.
    maxOrderNotional: formatUnits(parseUnits(m.max_order_notional) ?? 0n),
    maxTotalNotional: formatUnits(parseUnits(m.max_total_notional) ?? 0n),
    maxLeverage: m.max_leverage,
    crossMargin: m.cross_margin,
    reduceOnly: m.reduce_only,
  };
}

const priceRow = z.object({
  asset_id: z.string(),
  usd: z.string(),
  ts: z.date(),
  decimals: z.number().int().nullable(),
  spam: z.boolean().nullable(),
});

/** Rewraps every data key of one table, inside the rotation's transaction. */
async function rewrapTable(
  client: pg.PoolClient,
  table: 'managed_keys' | 'venue_keys',
  rewrap: (place: SealedPlace, dek: string) => string,
): Promise<number> {
  if (table === 'managed_keys') {
    const { rows } = await client.query<{ tenant_id: string; wallet_id: string; dek: string }>(
      'SELECT tenant_id, wallet_id, dek FROM managed_keys',
    );
    for (const row of rows) {
      const ref = { tenantId: row.tenant_id, walletId: row.wallet_id };
      await client.query(
        'UPDATE managed_keys SET dek = $1, updated_at = now() WHERE tenant_id = $2 AND wallet_id = $3',
        [rewrap({ kind: 'wallet', ref }, row.dek), row.tenant_id, row.wallet_id],
      );
    }
    return rows.length;
  }
  const { rows } = await client.query<{
    id: string;
    tenant_id: string;
    managed_wallet_id: string;
    venue: string;
    network: 'mainnet' | 'testnet';
    address: string;
    dek: string;
  }>('SELECT id, tenant_id, managed_wallet_id, venue, network, address, dek FROM venue_keys');
  for (const row of rows) {
    const ref = { tenantId: row.tenant_id, walletId: row.managed_wallet_id, venue: row.venue, network: row.network };
    await client.query('UPDATE venue_keys SET dek = $1 WHERE id = $2', [
      rewrap({ kind: 'venue', ref, address: row.address }, row.dek),
      row.id,
    ]);
  }
  return rows.length;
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
    tickets: createPgTicketStore(pool),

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
        await client.query('LOCK TABLE managed_keys, venue_keys, swap_deposit_phrase IN EXCLUSIVE MODE');
        const count =
          (await rewrapTable(client, 'managed_keys', rewrap)) +
          (await rewrapTable(client, 'venue_keys', rewrap)) +
          (await rewrapPhrase(client, (dek) => rewrap({ kind: 'deposits' }, dek)));
        const updated = await client.query(
          'UPDATE signer_platform SET salt = $1, kdf = $2, check_value = $3, updated_at = now()',
          [record.salt, JSON.stringify(record.kdf), record.checkValue],
        );
        if (updated.rowCount !== 1) throw new Error('the platform key does not exist yet');
        await client.query('COMMIT');
        return count;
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

    async readVenueKey(ref: VenueRef) {
      const { rows } = await pool.query<{ address: string; dek: string; secret: string }>(
        `SELECT address, dek, secret FROM venue_keys
         WHERE tenant_id = $1 AND managed_wallet_id = $2 AND venue = $3 AND network = $4 AND state = 'active'`,
        [ref.tenantId, ref.walletId, ref.venue, ref.network],
      );
      return rows[0];
    },

    async replaceVenueKey(ref, key, state) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE venue_keys SET state = 'replaced', replaced_at = now()
           WHERE tenant_id = $1 AND managed_wallet_id = $2 AND venue = $3 AND network = $4
             AND state IN ('active', 'pending')`,
          [ref.tenantId, ref.walletId, ref.venue, ref.network],
        );
        await client.query(
          `INSERT INTO venue_keys (tenant_id, managed_wallet_id, venue, network, address, dek, secret, state)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [ref.tenantId, ref.walletId, ref.venue, ref.network, key.address, key.dek, key.secret, state],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (sqlState(error) === '23503')
          throw new WalletNotFoundError('no such wallet in this workspace', { cause: error });
        throw error;
      } finally {
        client.release();
      }
    },

    async confirmVenueKey(ref, address) {
      const { rowCount } = await pool.query(
        `UPDATE venue_keys SET state = 'active'
         WHERE tenant_id = $1 AND managed_wallet_id = $2 AND venue = $3 AND network = $4 AND address = $5
           AND state IN ('active', 'pending')`,
        [ref.tenantId, ref.walletId, ref.venue, ref.network, address],
      );
      return rowCount === 1;
    },

    async venueKeyAddresses(ref, limit) {
      const { rows } = await pool.query<{ address: string }>(
        `SELECT address FROM venue_keys
         WHERE tenant_id = $1 AND managed_wallet_id = $2 AND venue = $3 AND network = $4
         ORDER BY created_at DESC LIMIT $5`,
        [ref.tenantId, ref.walletId, ref.venue, ref.network, limit],
      );
      return rows.map((r) => r.address);
    },

    async readMandate(id) {
      try {
        const { rows } = await pool.query(
          `SELECT id, tenant_id, managed_wallet_id, kind, venue, network, markets, sides,
                  max_order_notional::text, max_total_notional::text, max_leverage, cross_margin,
                  sell_asset, buy_asset, max_sell::text, min_buy::text, reduce_only, expires_at, revoked_at
           FROM trade_mandates WHERE id = $1`,
          [id],
        );
        return mandateOf(rows[0]);
      } catch (error) {
        if (sqlState(error) === '22P02') return undefined;
        throw error;
      }
    },

    async signedSoFar(ref, mandateId, now) {
      const { rows } = await pool.query<{ mandate: string; sold: string; day: string; minute: number }>(
        `SELECT
           coalesce(sum(notional) FILTER (WHERE mandate_id = $3::uuid), 0)::text AS mandate,
           coalesce(sum(amount) FILTER (WHERE mandate_id = $3::uuid), 0)::text AS sold,
           coalesce(sum(notional) FILTER (WHERE signed_at > $4::timestamptz - interval '24 hours'), 0)::text AS day,
           (count(*) FILTER (WHERE opening > 0 AND signed_at > $4::timestamptz - interval '1 minute'))::int AS minute
         FROM venue_signatures
         WHERE tenant_id = $1 AND managed_wallet_id = $2
           AND (mandate_id = $3::uuid OR signed_at > $4::timestamptz - interval '24 hours')`,
        [ref.tenantId, ref.walletId, mandateId, now],
      );
      const [row] = rows;
      return {
        mandate: parseUnits(row?.mandate ?? '0') ?? 0n,
        mandateSold: BigInt(row?.sold ?? '0'),
        walletDay: parseUnits(row?.day ?? '0') ?? 0n,
        walletMinute: row?.minute ?? 0,
      };
    },

    async recordSignature(record) {
      const { ref } = record;
      await pool.query(
        `INSERT INTO venue_signatures
           (tenant_id, managed_wallet_id, venue, network, purpose, mandate_id, opening, notional, amount, signed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          ref.tenantId,
          ref.walletId,
          ref.venue,
          ref.network,
          record.purpose,
          record.mandateId,
          record.opening,
          formatUnits(record.notional),
          record.amount.toString(),
          record.at,
        ],
      );
    },

    async latestPrices(assets) {
      const { rows } = await pool.query(
        `SELECT p.asset_id, p.usd::text AS usd, p.ts, a.decimals, a.spam
         FROM latest_prices p LEFT JOIN assets a ON a.id = p.asset_id
         WHERE p.asset_id = ANY($1::text[])`,
        [assets],
      );
      const prices = new Map<string, PriceRecord>();
      for (const row of rows) {
        const parsed = priceRow.safeParse(row);
        if (!parsed.success) continue;
        const { asset_id: asset, usd, ts, decimals, spam } = parsed.data;
        prices.set(asset, { usd, at: ts, decimals, spam });
      }
      return prices;
    },

    async nextNonce(ref, signer, floor) {
      const { rows } = await pool.query<{ last_nonce: string }>(
        `INSERT INTO venue_nonces (venue, network, signer, last_nonce) VALUES ($1, $2, $3, $4)
         ON CONFLICT (venue, network, signer)
           DO UPDATE SET last_nonce = greatest(venue_nonces.last_nonce + 1, EXCLUDED.last_nonce), updated_at = now()
         RETURNING last_nonce::text`,
        [ref.venue, ref.network, signer, floor],
      );
      return Number(rows[0]?.last_nonce);
    },

    close: () => pool.end(),
  };
}
