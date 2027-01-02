import type { InviteStatus, InviteSummary } from '@defigents/api-contract';
import { MAX_PENDING_INVITES, type InviteRecord } from '@defigents/db';
import type { SessionPolicy } from '../config.ts';
import { randomToken, sha256Hex } from './crypto.ts';
import type { AuthRepository, ClientInfo } from './repository.ts';
import { requireRecentReauth, type SessionContext } from './session.ts';

export interface InviteDeps {
  repo: AuthRepository;
  policy: SessionPolicy;
  /** Origin of the web app, where the invite link points. */
  webOrigin: string;
  now?: () => Date;
}

export interface InviteList {
  allowed: boolean;
  maxPending: number;
  invites: InviteSummary[];
  signup: { open: boolean; url: string };
}

export function inviteStatus(invite: InviteRecord, now: Date): InviteStatus {
  if (invite.usedAt !== null) return 'used';
  if (invite.revokedAt !== null) return 'revoked';
  return invite.expiresAt.getTime() <= now.getTime() ? 'expired' : 'pending';
}

function summary(invite: InviteRecord, now: Date): InviteSummary {
  return {
    id: invite.id,
    note: invite.note,
    status: inviteStatus(invite, now),
    createdAt: invite.createdAt.toISOString(),
    expiresAt: invite.expiresAt.toISOString(),
    usedAt: invite.usedAt === null ? null : invite.usedAt.toISOString(),
  };
}

/**
 * Invites from the site (ADR 0014): one-time links that open a new, separate user and workspace,
 * through the same first-access flow as the CLI link. Creating one needs a recent re-authentication
 * (it lets someone in); revoking reduces risk, so it does not.
 */
export class InviteService {
  readonly #repo: AuthRepository;
  readonly #policy: SessionPolicy;
  readonly #webOrigin: string;
  readonly #now: () => Date;

  constructor(deps: InviteDeps) {
    this.#repo = deps.repo;
    this.#policy = deps.policy;
    this.#webOrigin = deps.webOrigin;
    this.#now = deps.now ?? (() => new Date());
  }

  async list(ctx: SessionContext): Promise<InviteList> {
    const [{ allowed, invites }, open] = await Promise.all([this.#repo.invites(ctx.userId), this.#repo.isSignupOpen()]);
    const now = this.#now();
    return {
      allowed,
      maxPending: MAX_PENDING_INVITES,
      invites: invites.map((invite) => summary(invite, now)),
      signup: { open, url: `${this.#webOrigin}/setup` },
    };
  }

  /** Lets anybody who reaches the site make an account, or stops it: closing takes risk away, and asks for no passkey. */
  async chooseSignup(ctx: SessionContext, open: boolean, client: ClientInfo): Promise<InviteList> {
    if (open) requireRecentReauth(ctx, this.#policy, this.#now());
    await this.#repo.chooseSignup(ctx.userId, open, client);
    return this.list(ctx);
  }

  /** Returns the link once: only its hash is stored. */
  async create(
    ctx: SessionContext,
    note: string | undefined,
    client: ClientInfo,
  ): Promise<{ invite: InviteSummary; url: string }> {
    requireRecentReauth(ctx, this.#policy, this.#now());
    const token = randomToken();
    const cleanNote = note === undefined || note === '' ? null : note;
    const invite = await this.#repo.createInvite(ctx.userId, sha256Hex(token), cleanNote, client);
    return { invite: summary(invite, this.#now()), url: `${this.#webOrigin}/setup#token=${token}` };
  }

  revoke(ctx: SessionContext, inviteId: string, client: ClientInfo): Promise<void> {
    return this.#repo.revokeInvite(ctx.userId, inviteId, client);
  }
}
