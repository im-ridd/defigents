import type pg from 'pg';
import { z } from 'zod';
import type { StoredPhrase, Ticket, TicketSignature, TicketStore } from '../deposits/tickets.ts';
import { formatUnits, parseUnits } from '../venues/decimal.ts';

/**
 * The tables of the swaps through deposit addresses of ours (migrations 0184–0185), which only the signer's role
 * reaches. That role can add tickets and signatures, and never change or remove one.
 */

const baseUnits = z
  .string()
  .regex(/^\d{1,78}$/u)
  .transform(BigInt);
/** numeric(38,18) as text. */
const dollars = z.string().transform((text, ctx) => {
  const value = parseUnits(text);
  if (value === undefined) ctx.addIssue({ code: 'custom', message: 'not a decimal' });
  return value ?? 0n;
});

const ticketRow = z
  .object({
    id: z.string(),
    tenant_id: z.string(),
    key_index: z.number().int().positive(),
    chain: z.string(),
    sell_asset: z.string(),
    buy_asset: z.string(),
    sell_amount: baseUnits,
    min_buy: baseUnits,
    recipient: z.string(),
    refund_to: z.string(),
    fee_bps: z.number().int(),
    fee_to: z.string().nullable(),
    repay_bps: z.number().int(),
    deposit_address: z.string(),
    value: dollars,
    expires_at: z.date(),
  })
  .transform((r): Ticket => ({
    id: r.id,
    tenantId: r.tenant_id,
    keyIndex: r.key_index,
    chain: r.chain,
    sellAsset: r.sell_asset,
    buyAsset: r.buy_asset,
    sellAmount: r.sell_amount,
    minBuy: r.min_buy,
    recipient: r.recipient,
    refundTo: r.refund_to,
    feeBps: r.fee_bps,
    feeTo: r.fee_to,
    repayBps: r.repay_bps,
    depositAddress: r.deposit_address,
    value: r.value,
    expiresAt: r.expires_at,
  }));

const signatureRow = z
  .object({
    ticket_id: z.string(),
    purpose: z.enum(['swap', 'approve', 'deliver', 'refund', 'fee', 'repay', 'gas', 'fund', 'sweep', 'account']),
    amount: baseUnits,
    gas_value: dollars,
    slot: z.string(),
    hash: z.string(),
    signed_at: z.date(),
  })
  .transform((r): TicketSignature => ({
    ticketId: r.ticket_id,
    purpose: r.purpose,
    amount: r.amount,
    gasValue: r.gas_value,
    slot: r.slot,
    hash: r.hash,
    at: r.signed_at,
  }));

const totalsRow = z.object({ swapped: dollars, gas: dollars, funded: dollars });

/** The deposits' phrase within a change of the platform passphrase; how many keys it was. */
export async function rewrapPhrase(client: pg.PoolClient, rewrap: (dek: string) => string): Promise<number> {
  const { rows } = await client.query<{ dek: string }>('SELECT dek FROM swap_deposit_phrase');
  for (const { dek } of rows) await client.query('UPDATE swap_deposit_phrase SET dek = $1', [rewrap(dek)]);
  return rows.length;
}

export function createPgTicketStore(pool: pg.Pool): TicketStore {
  return {
    async readPhrase() {
      const { rows } = await pool.query<StoredPhrase>(
        `SELECT dek, secret, confirmed_at AS "confirmedAt", paused_at AS "pausedAt" FROM swap_deposit_phrase`,
      );
      return rows[0];
    },

    async savePhrase(key) {
      const { rowCount } = await pool.query(
        `INSERT INTO swap_deposit_phrase (dek, secret) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET dek = EXCLUDED.dek, secret = EXCLUDED.secret
           WHERE swap_deposit_phrase.confirmed_at IS NULL`,
        [key.dek, key.secret],
      );
      return rowCount === 1;
    },

    async confirmPhrase(at) {
      await pool.query('UPDATE swap_deposit_phrase SET confirmed_at = $1 WHERE confirmed_at IS NULL', [at]);
    },

    async setPaused(at) {
      await pool.query('UPDATE swap_deposit_phrase SET paused_at = $1', [at]);
    },

    async nextKeyIndex() {
      const { rows } = await pool.query<{ last_index: number }>(
        'UPDATE swap_deposit_phrase SET last_index = last_index + 1 RETURNING last_index',
      );
      const [row] = rows;
      if (!row) throw new Error('the phrase of the deposit addresses does not exist yet');
      return row.last_index;
    },

    async insertTicket(t) {
      await pool.query(
        `INSERT INTO swap_tickets
           (id, tenant_id, key_index, chain, sell_asset, buy_asset, sell_amount, min_buy, recipient, refund_to,
            fee_bps, fee_to, repay_bps, deposit_address, value, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          t.id,
          t.tenantId,
          t.keyIndex,
          t.chain,
          t.sellAsset,
          t.buyAsset,
          t.sellAmount.toString(),
          t.minBuy.toString(),
          t.recipient,
          t.refundTo,
          t.feeBps,
          t.feeTo,
          t.repayBps,
          t.depositAddress,
          formatUnits(t.value),
          t.expiresAt,
        ],
      );
    },

    async readTicket(id) {
      const { rows } = await pool.query(
        `SELECT id, tenant_id, key_index, chain, sell_asset, buy_asset, sell_amount::text, min_buy::text, recipient,
                refund_to, fee_bps, fee_to, repay_bps, deposit_address, value::text, expires_at
         FROM swap_tickets WHERE id = $1`,
        [id],
      );
      const [row] = rows as unknown[];
      return row === undefined ? undefined : ticketRow.parse(row);
    },

    async signaturesOf(ticketId) {
      const { rows } = await pool.query(
        `SELECT ticket_id, purpose, amount::text, gas_value::text, slot, hash, signed_at
         FROM swap_ticket_signatures WHERE ticket_id = $1 ORDER BY id`,
        [ticketId],
      );
      return rows.map((row) => signatureRow.parse(row));
    },

    async recordSignature(s) {
      await pool.query(
        `INSERT INTO swap_ticket_signatures (ticket_id, purpose, amount, gas_value, slot, hash, signed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [s.ticketId, s.purpose, s.amount.toString(), formatUnits(s.gasValue), s.slot, s.hash, s.at],
      );
    },

    async signedSince(since) {
      const { rows } = await pool.query(
        `SELECT
           (SELECT coalesce(sum(t.value), 0)::text FROM swap_tickets t WHERE EXISTS (
              SELECT FROM swap_ticket_signatures s
              WHERE s.ticket_id = t.id AND s.purpose = 'swap' AND s.signed_at > $1)) AS swapped,
           (SELECT coalesce(sum(s.gas_value), 0)::text FROM swap_ticket_signatures s
              WHERE s.purpose IN ('gas', 'account') AND s.signed_at > $1) AS gas,
           (SELECT coalesce(sum(s.gas_value), 0)::text FROM swap_ticket_signatures s
              WHERE s.purpose = 'fund' AND s.signed_at > $1) AS funded`,
        [since],
      );
      return totalsRow.parse(rows[0]);
    },
  };
}
