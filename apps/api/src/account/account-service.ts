import { AuthenticationRequiredError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { AccountRepository, AuditPage, Profile } from './account-repository.ts';

/** Who may read the audit log of a workspace (brief §7, RBAC). */
const AUDIT_READERS = new Set(['owner', 'admin']);

export class AccountService {
  readonly #repo: AccountRepository;

  constructor(repo: AccountRepository) {
    this.#repo = repo;
  }

  async profile(userId: string): Promise<Profile> {
    const profile = await this.#repo.profile(userId);
    // A live session whose user no longer exists: treat as signed out.
    if (!profile) throw new AuthenticationRequiredError();
    return profile;
  }

  async auditLog(
    userId: string,
    tenantId: string,
    page: { before: bigint | undefined; limit: number },
  ): Promise<AuditPage> {
    const role = await this.#repo.membershipRole(userId, tenantId);
    // Not a member: answer as if the workspace did not exist.
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (!AUDIT_READERS.has(role)) throw new ForbiddenError('Only owners and admins can see the activity log');
    return this.#repo.auditPage({ tenantId, userId }, page);
  }
}
