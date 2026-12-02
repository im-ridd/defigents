import type { ProtocolChoice } from '@defigents/api-contract';
import { decimal, type DecimalString, type ProtocolInfo } from '@defigents/core';
import { recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { and, eq } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';

const { protocolPreferences, protocols } = schema;

const decimalOrNull = (value: string | null): DecimalString | null => (value === null ? null : decimal(value));

/** Facts about DeFi protocols (global) and the workspace's choices on them (ADR 0020). */
export class ProtocolsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Every protocol known, by slug. */
  async infos(): Promise<Map<string, ProtocolInfo>> {
    const rows = await this.#db.select().from(protocols);
    return new Map(
      rows.map((r) => [
        r.slug,
        {
          slug: r.slug,
          name: r.name,
          category: r.category,
          tvlUsd: decimalOrNull(r.tvlUsd),
          tvlChange7d: decimalOrNull(r.tvlChange7d),
          listedAt: r.listedAt,
          audits: r.audits,
          url: r.url,
          lastHack: r.lastHackAt === null ? null : { at: r.lastHackAt, lostUsd: decimalOrNull(r.lastHackLostUsd) },
        },
      ]),
    );
  }

  /** The workspace's choices, by protocol slug. */
  async preferences(ctx: TenantContext): Promise<Map<string, ProtocolChoice>> {
    const rows = await withTenant(this.#db, ctx, (tx) =>
      tx
        .select({ protocol: protocolPreferences.protocol, choice: protocolPreferences.choice })
        .from(protocolPreferences),
    );
    return new Map(rows.map((r) => [r.protocol, r.choice === 'trusted' ? 'trusted' : 'hidden']));
  }

  /** Trusts or hides a protocol for the workspace (replacing an earlier choice). */
  set(ctx: TenantContext, protocol: string, choice: ProtocolChoice): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      await tx
        .insert(protocolPreferences)
        .values({ tenantId: ctx.tenantId, protocol, choice })
        .onConflictDoUpdate({
          target: [protocolPreferences.tenantId, protocolPreferences.protocol],
          set: { choice, updatedAt: new Date() },
        });
      await recordAudit(tx, ctx, { action: 'protocol.preference.set', target: protocol, data: { choice } });
    });
  }

  /** Forgets the workspace's choice on a protocol. */
  remove(ctx: TenantContext, protocol: string): Promise<void> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx
        .delete(protocolPreferences)
        .where(and(eq(protocolPreferences.tenantId, ctx.tenantId), eq(protocolPreferences.protocol, protocol)))
        .returning({ choice: protocolPreferences.choice });
      if (!row) throw new NotFoundError('No choice on this protocol');
      await recordAudit(tx, ctx, { action: 'protocol.preference.removed', target: protocol, data: {} });
    });
  }
}
