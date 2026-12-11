import type { ChangeSignerPassphraseBody, OperatorSignerResponse } from '@defigents/api-contract';
import type { AuditEvent } from '@defigents/db';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError, WrongPassphraseError } from '../errors.ts';
import { signerState } from './agents-service.ts';
import type { Signer } from './signer-client.ts';

export interface SignerOperatorDeps {
  readonly signer: Signer;
  /** The workspaces the operator owns, or undefined when the user is not the operator. */
  readonly operatorWorkspaces: (userId: string) => Promise<string[] | undefined>;
  /** Writes a platform event into the audit of those workspaces. */
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

/**
 * The signer on the operator page (ADR 0041): the platform passphrase chosen once, unlock with
 * passkey and passphrase, lock without (it lowers the risk), change of passphrase. Only the
 * platform's own account; anyone else finds nothing. Passphrases only pass through.
 */
export class SignerOperatorService {
  readonly #deps: SignerOperatorDeps;
  readonly #now: () => Date;

  constructor(deps: SignerOperatorDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #operator(session: SessionContext, reauth: boolean): Promise<string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    if (reauth) requireRecentReauth(session, this.#deps.policy, this.#now());
    return workspaces;
  }

  async state(session: SessionContext): Promise<OperatorSignerResponse> {
    await this.#operator(session, false);
    return { state: await signerState(this.#deps.signer) };
  }

  async initialize(session: SessionContext, passphrase: string): Promise<OperatorSignerResponse> {
    const workspaces = await this.#operator(session, true);
    await this.#deps.signer.initialize(passphrase);
    await this.#deps.audit(session.userId, workspaces, { action: 'signer.initialized' });
    return this.state(session);
  }

  async unlock(session: SessionContext, passphrase: string): Promise<OperatorSignerResponse> {
    const workspaces = await this.#operator(session, true);
    try {
      await this.#deps.signer.unlock(passphrase);
    } catch (error) {
      if (error instanceof WrongPassphraseError) {
        await this.#deps.audit(session.userId, workspaces, { action: 'signer.unlock_failed' });
      }
      throw error;
    }
    await this.#deps.audit(session.userId, workspaces, { action: 'signer.unlocked' });
    return this.state(session);
  }

  async lock(session: SessionContext): Promise<OperatorSignerResponse> {
    const workspaces = await this.#operator(session, false);
    await this.#deps.signer.lock();
    await this.#deps.audit(session.userId, workspaces, { action: 'signer.locked' });
    return this.state(session);
  }

  async changePassphrase(session: SessionContext, body: ChangeSignerPassphraseBody): Promise<OperatorSignerResponse> {
    const workspaces = await this.#operator(session, true);
    const rewrapped = await this.#deps.signer.changePassphrase(body.current, body.next);
    await this.#deps.audit(session.userId, workspaces, { action: 'signer.passphrase_changed', data: { rewrapped } });
    return this.state(session);
  }
}
