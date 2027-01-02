import { randomUUID } from 'node:crypto';
import type { AuthenticationCredential, CeremonyStart, RegistrationCredential } from '@defigents/api-contract';
import type { SessionPolicy } from '../config.ts';
import {
  InvalidBootstrapLinkError,
  InvalidRecoveryCodeError,
  NotFoundError,
  PasskeyRejectedError,
  SignupClosedError,
} from '../errors.ts';
import { assertSameSession, startCeremony, takeCeremony } from './ceremony.ts';
import { sha256Hex, userHandleToUuid } from './crypto.ts';
import type { FlowStore } from './flows.ts';
import { hashRecoveryCode, newRecoveryCodeSet, normalizeRecoveryCode } from './recovery-codes.ts';
import type { AuthRepository, ClientInfo, SessionMethod } from './repository.ts';
import {
  draftSession,
  hashSessionToken,
  isWellFormedToken,
  reauthUntil,
  type IssuedSession,
  type SessionContext,
} from './session.ts';
import type { StoredPasskey, WebAuthn } from './webauthn.ts';

export interface AuthDeps {
  repo: AuthRepository;
  flows: FlowStore;
  webauthn: WebAuthn;
  policy: SessionPolicy;
  now?: () => Date;
}

export interface SetupInput {
  /** Without one, sign-up must be open. */
  token?: string | undefined;
  displayName: string;
  workspaceName: string;
}

const FIRST_PASSKEY_NAME = 'Main passkey';

/**
 * Sign-in use cases (ADR 0006): first access from a one-time link or an open sign-up, passkey login,
 * recovery-code login, re-authentication for sensitive actions, logout.
 */
export class AuthService {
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

  isSignupOpen(): Promise<boolean> {
    return this.#repo.isSignupOpen();
  }

  /** Both are looked at again when the account is made. */
  async #mayEnter(tokenHash: string | null): Promise<void> {
    if (tokenHash === null) {
      if (!(await this.#repo.isSignupOpen())) throw new SignupClosedError();
    } else if (!(await this.#repo.isBootstrapTokenValid(tokenHash))) {
      throw new InvalidBootstrapLinkError();
    }
  }

  async startSetup(input: SetupInput): Promise<CeremonyStart> {
    const tokenHash = input.token === undefined ? null : sha256Hex(input.token);
    await this.#mayEnter(tokenHash);
    const userId = randomUUID();
    const ceremony = await this.#webauthn.registrationOptions({ userId, userName: input.displayName, exclude: [] });
    return startCeremony(this.#flows, ceremony, {
      kind: 'setup',
      challenge: ceremony.challenge,
      userId,
      tokenHash,
      displayName: input.displayName,
      workspaceName: input.workspaceName,
    });
  }

  /** Creates the user and their workspace; the recovery codes are returned once and never again. */
  async finishSetup(
    flowId: string,
    credential: RegistrationCredential,
    client: ClientInfo,
  ): Promise<{ session: IssuedSession; recoveryCodes: string[] }> {
    const flow = await takeCeremony(this.#flows, flowId, 'setup');
    const passkey = await this.#webauthn.verifyRegistration(credential, flow.challenge);
    const recovery = newRecoveryCodeSet();
    const draft = draftSession('setup', this.#policy, this.#now(), true);
    const sessionId = await this.#repo.createOwnerWorkspace(
      {
        tokenHash: flow.tokenHash,
        userId: flow.userId,
        tenantId: randomUUID(),
        displayName: flow.displayName,
        workspaceName: flow.workspaceName,
        passkey: { ...passkey, name: FIRST_PASSKEY_NAME },
        recoveryCodeHashes: recovery.hashes,
        session: draft.row,
      },
      client,
    );
    return {
      session: { token: draft.token, sessionId, expiresAt: draft.row.expiresAt },
      recoveryCodes: recovery.codes,
    };
  }

  /** Usernameless login: the browser offers every passkey of this site. */
  async startLogin(): Promise<CeremonyStart> {
    const ceremony = await this.#webauthn.authenticationOptions();
    return startCeremony(this.#flows, ceremony, { kind: 'login', challenge: ceremony.challenge });
  }

  async finishLogin(flowId: string, credential: AuthenticationCredential, client: ClientInfo): Promise<IssuedSession> {
    const flow = await takeCeremony(this.#flows, flowId, 'login');
    const handle = credential.response.userHandle;
    const userId = handle === undefined ? undefined : userHandleToUuid(handle);
    if (userId === undefined) throw new PasskeyRejectedError();
    const stored = await this.#findPasskey(userId, credential.id);
    const counter = await this.#webauthn.verifyAuthentication(credential, flow.challenge, stored);
    return this.#open(userId, 'passkey', client, { id: stored.id, counter });
  }

  /** Emergency access: consumes one code and allows sensitive actions at once (to add a new passkey). */
  async loginWithRecoveryCode(code: string, client: ClientInfo): Promise<IssuedSession> {
    const canonical = normalizeRecoveryCode(code);
    if (canonical === undefined) throw new InvalidRecoveryCodeError();
    const userId = await this.#repo.redeemRecoveryCode(hashRecoveryCode(canonical));
    if (userId === undefined) throw new InvalidRecoveryCodeError();
    return this.#open(userId, 'recovery', client);
  }

  /** Session behind a cookie token, or undefined (unknown, revoked, expired or idle). */
  async authenticate(token: string): Promise<SessionContext | undefined> {
    if (!isWellFormedToken(token)) return undefined;
    const resolved = await this.#repo.resolveSession(hashSessionToken(token), this.#policy.idleSeconds);
    return (
      resolved && {
        sessionId: resolved.sessionId,
        userId: resolved.userId,
        method: resolved.method,
        expiresAt: resolved.expiresAt,
        reauthAt: resolved.reauthAt,
      }
    );
  }

  reauthUntil(ctx: SessionContext): Date | null {
    return reauthUntil(ctx, this.#policy, this.#now());
  }

  async startReauth(ctx: SessionContext): Promise<CeremonyStart> {
    const ceremony = await this.#webauthn.authenticationOptions(await this.#repo.listPasskeyRefs(ctx.userId));
    return startCeremony(this.#flows, ceremony, {
      kind: 'reauth',
      challenge: ceremony.challenge,
      userId: ctx.userId,
      sessionId: ctx.sessionId,
    });
  }

  /** Proves presence again; sensitive actions are allowed for the configured minutes. */
  async finishReauth(
    ctx: SessionContext,
    flowId: string,
    credential: AuthenticationCredential,
    client: ClientInfo,
  ): Promise<Date> {
    const flow = await takeCeremony(this.#flows, flowId, 'reauth');
    assertSameSession(flow, ctx.sessionId, ctx.userId);
    const stored = await this.#findPasskey(ctx.userId, credential.id);
    const counter = await this.#webauthn.verifyAuthentication(credential, flow.challenge, stored);
    const at = await this.#repo.markReauth(ctx.userId, ctx.sessionId, { id: stored.id, counter }, client);
    return new Date(at.getTime() + this.#policy.reauthSeconds * 1000);
  }

  async logout(ctx: SessionContext, client: ClientInfo): Promise<void> {
    await this.#repo.revokeSession(ctx.userId, ctx.sessionId, client, { type: 'logout' });
  }

  /** Ends one of the user's sessions (e.g. a lost device). Reducing risk never needs re-authentication. */
  async revokeSession(ctx: SessionContext, sessionId: string, client: ClientInfo): Promise<void> {
    const revoked = await this.#repo.revokeSession(ctx.userId, sessionId, client, {
      type: 'session.revoked',
      data: { sessionId },
    });
    if (!revoked) throw new NotFoundError('Session not found');
  }

  async #findPasskey(userId: string, credentialId: string): Promise<StoredPasskey> {
    const stored = await this.#repo.findPasskey(userId, credentialId);
    if (!stored) throw new PasskeyRejectedError();
    return stored;
  }

  async #open(
    userId: string,
    method: SessionMethod,
    client: ClientInfo,
    usedPasskey?: { id: string; counter: number },
  ): Promise<IssuedSession> {
    const draft = draftSession(method, this.#policy, this.#now(), method === 'recovery');
    const sessionId = await this.#repo.openSession(userId, draft.row, client, { type: `login.${method}` }, usedPasskey);
    return { token: draft.token, sessionId, expiresAt: draft.row.expiresAt };
  }
}
