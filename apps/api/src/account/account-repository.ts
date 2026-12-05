import type { MembershipRole } from '@defigents/api-contract';
import { inviteAllowed, schema, verifyAuditChain, withTenant, withUser, type Database } from '@defigents/db';
import { and, desc, eq, lt } from 'drizzle-orm';

const { auditLog, memberships, tenants, users } = schema;

export interface Profile {
  user: { id: string; displayName: string };
  canInvite: boolean;
  /** The platform's own account (ADR 0031): the same one that may invite. */
  operator: boolean;
  tenants: { id: string; name: string; role: MembershipRole }[];
}

export interface AuditPage {
  entries: {
    seq: bigint;
    action: string;
    target: string | null;
    actorUserId: string | null;
    data: Record<string, unknown>;
    createdAt: Date;
    hash: string;
  }[];
  /** First broken link of the whole chain, undefined when intact. */
  brokenAt: bigint | undefined;
}

/** Reads about the signed-in user and their workspaces. Every query runs under RLS. */
export class AccountRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  profile(userId: string): Promise<Profile | undefined> {
    return withUser(this.#db, userId, async (tx) => {
      const [user] = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, userId));
      if (!user) return undefined;
      const rows = await tx
        .select({ id: tenants.id, name: tenants.name, role: memberships.role })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(eq(memberships.userId, userId))
        .orderBy(tenants.createdAt);
      const own = await inviteAllowed(tx);
      return { user, canInvite: own, operator: own, tenants: rows };
    });
  }

  async membershipRole(userId: string, tenantId: string): Promise<MembershipRole | undefined> {
    const [row] = await withTenant(this.#db, { tenantId, userId }, (tx) =>
      tx
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId))),
    );
    return row?.role;
  }

  auditPage(
    ctx: { tenantId: string; userId: string },
    page: { before: bigint | undefined; limit: number },
  ): Promise<AuditPage> {
    return withTenant(this.#db, ctx, async (tx) => {
      const entries = await tx
        .select({
          seq: auditLog.seq,
          action: auditLog.action,
          target: auditLog.target,
          actorUserId: auditLog.actorUserId,
          data: auditLog.data,
          createdAt: auditLog.createdAt,
          hash: auditLog.hash,
        })
        .from(auditLog)
        .where(page.before === undefined ? undefined : lt(auditLog.seq, page.before))
        .orderBy(desc(auditLog.seq))
        .limit(page.limit);
      return { entries, brokenAt: await verifyAuditChain(tx, ctx.tenantId) };
    });
  }
}
