import type { CeremonyStart, PasskeySummary, RegistrationCredential } from '@defigents/api-contract';
import type { SessionPolicy } from '../config.ts';
import { assertSameSession, startCeremony, takeCeremony } from './ceremony.ts';
import type { FlowStore } from './flows.ts';
import { newRecoveryCodeSet } from './recovery-codes.ts';
import type { AuthRepository, ClientInfo, SecurityOverview } from './repository.ts';
import { requireRecentReauth, type SessionContext } from './session.ts';
import type { WebAuthn } from './webauthn.ts';
import type { AuthDeps } from './auth-service.ts';

/**
 * Management of the user's credentials: passkeys and recovery codes. Every change requires a
 * recent re-authentication (brief §7: sensitive actions need re-auth).
 */
export class CredentialService {
  readonly #repo: AuthRepository;
  readonly #flows: FlowStore;
  readonly #webauthn: WebAuthn;
  readonly #policy: SessionPolicy;
  readonly #now: () => Date;

  constructor(deps: AuthDeps) {
    this.#repo = deps.repo;
    this.#flows = deps.flows;
    this.#webauthn = deps.webauthn;
    this.#policy = deps.policy;
    this.#now = deps.now ?? (() => new Date());
  }

  overview(ctx: SessionContext): Promise<SecurityOverview> {
    return this.#repo.securityOverview(ctx.userId);
  }

  async startAddPasskey(ctx: SessionContext): Promise<CeremonyStart> {
    this.#requireReauth(ctx);
    const ceremony = await this.#webauthn.registrationOptions({
      userId: ctx.userId,
      userName: await this.#repo.displayName(ctx.userId),
      // The browser refuses an authenticator that already holds one of these passkeys.
      exclude: await this.#repo.listPasskeyRefs(ctx.userId),
    });
    return startCeremony(this.#flows, ceremony, {
      kind: 'add-passkey',
      challenge: ceremony.challenge,
      userId: ctx.userId,
      sessionId: ctx.sessionId,
    });
  }

  async finishAddPasskey(
    ctx: SessionContext,
    input: { flowId: string; name: string; credential: RegistrationCredential },
    client: ClientInfo,
  ): Promise<PasskeySummary> {
    this.#requireReauth(ctx);
    const flow = await takeCeremony(this.#flows, input.flowId, 'add-passkey');
    assertSameSession(flow, ctx.sessionId, ctx.userId);
    const passkey = await this.#webauthn.verifyRegistration(input.credential, flow.challenge);
    await this.#repo.addPasskey(ctx.userId, { ...passkey, name: input.name }, client);
    return {
      id: passkey.id,
      name: input.name,
      deviceType: passkey.deviceType,
      backedUp: passkey.backedUp,
      createdAt: this.#now().toISOString(),
      lastUsedAt: null,
    };
  }

  async removePasskey(ctx: SessionContext, passkeyId: string, client: ClientInfo): Promise<void> {
    this.#requireReauth(ctx);
    await this.#repo.removePasskey(ctx.userId, passkeyId, client);
  }

  /** Replaces all recovery codes; the new ones are returned once and never again. */
  async regenerateRecoveryCodes(ctx: SessionContext, client: ClientInfo): Promise<string[]> {
    this.#requireReauth(ctx);
    const recovery = newRecoveryCodeSet();
    await this.#repo.replaceRecoveryCodes(ctx.userId, recovery.hashes, client);
    return recovery.codes;
  }

  #requireReauth(ctx: SessionContext): void {
    requireRecentReauth(ctx, this.#policy, this.#now());
  }
}
