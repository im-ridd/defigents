import type { MembershipRole } from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { AgentsNotEnabledError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { AgentsRepository } from './agents-repository.ts';

/** Owners and admins manage Agents; viewers only see it. */
export const AGENTS_WRITERS: ReadonlySet<MembershipRole> = new Set<MembershipRole>(['owner', 'admin']);

export interface AgentsAccessDeps {
  readonly repository: Pick<AgentsRepository, 'activation'>;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly policy: SessionPolicy;
  readonly now: () => Date;
}

/** Who may see and who may change Agents in a workspace (ADR 0040). */
export class AgentsAccess {
  readonly #deps: AgentsAccessDeps;

  constructor(deps: AgentsAccessDeps) {
    this.#deps = deps;
  }

  /** Any member; a stranger is told the workspace does not exist. */
  async member(session: SessionContext, tenantId: string): Promise<MembershipRole> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    return role;
  }

  /** A writer of a workspace with Agents on; `reauth` also asks for a recent passkey check. */
  async manager(session: SessionContext, tenantId: string, reauth: boolean): Promise<TenantContext> {
    const role = await this.member(session, tenantId);
    if (!AGENTS_WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can manage the wallets of Agents');
    if (reauth) this.reauth(session);
    const ctx = { tenantId, userId: session.userId };
    if (!(await this.#deps.repository.activation(ctx))) throw new AgentsNotEnabledError();
    return ctx;
  }

  reauth(session: SessionContext): void {
    requireRecentReauth(session, this.#deps.policy, this.#deps.now());
  }
}
