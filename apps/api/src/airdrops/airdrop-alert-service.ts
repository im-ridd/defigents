import type { AirdropAlertsResponse, MembershipRole } from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import type { AirdropAlertRepository } from './airdrop-alert-repository.ts';
import { airdropAlerts, rewardsView } from './airdrop-alerts.ts';

export interface AirdropAlertDeps {
  readonly alerts: AirdropAlertRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly chainNames: () => Promise<Map<string, string>>;
  readonly now?: () => Date;
}

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);

/**
 * The airdrop alerts of a workspace (Fase 2 A6, ADR 0037): any member reads them, owners and admins
 * dismiss them for the whole workspace.
 */
export class AirdropAlertService {
  readonly #deps: AirdropAlertDeps;
  readonly #now: () => Date;

  constructor(deps: AirdropAlertDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can dismiss alerts');
    return { tenantId, userId: session.userId };
  }

  async list(session: SessionContext, tenantId: string): Promise<AirdropAlertsResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const read = await this.#deps.alerts.read(ctx);
    const chainNames = read.rewards.length > 0 ? await this.#deps.chainNames() : new Map<string, string>();
    return {
      alerts: airdropAlerts(read.cards, read.dismissed, this.#now()),
      ...rewardsView(read.rewards, chainNames),
    };
  }

  async dismiss(session: SessionContext, tenantId: string, key: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    await this.#deps.alerts.dismiss(ctx, key);
  }
}
