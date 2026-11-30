import type { CeremonyStart, DeviceLinkResponse, RegistrationCredential } from '@defigents/api-contract';
import { InvalidDeviceLinkError } from '../errors.ts';
import type { AuthDeps } from './auth-service.ts';
import { startCeremony, takeCeremony } from './ceremony.ts';
import { randomToken, sha256Hex } from './crypto.ts';
import type { ClientInfo } from './repository.ts';
import { draftSession, requireRecentReauth, type IssuedSession, type SessionContext } from './session.ts';

/** A device link must be opened within this time: while it lasts it is as good as the account. */
export const DEVICE_LINK_MINUTES = 10;

export interface DeviceLinkDeps extends AuthDeps {
  /** Origin of the web app, where the link points. */
  webOrigin: string;
}

/**
 * Adds another device to the signed-in user's account (ADR 0015). The signed-in device creates a
 * one-time link, shown as a QR code; the other device opens it, creates its own passkey there
 * (fingerprint, face or PIN) and is signed in. Creating the link needs a recent re-authentication.
 */
export class DeviceLinkService {
  readonly #deps: DeviceLinkDeps;
  readonly #now: () => Date;

  constructor(deps: DeviceLinkDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** Returns the link once: only its hash is stored. A new link replaces the unused ones. */
  async create(ctx: SessionContext, client: ClientInfo): Promise<DeviceLinkResponse> {
    requireRecentReauth(ctx, this.#deps.policy, this.#now());
    const token = randomToken();
    const expiresAt = new Date(this.#now().getTime() + DEVICE_LINK_MINUTES * 60_000);
    await this.#deps.repo.createDeviceLink(ctx.userId, sha256Hex(token), expiresAt, client);
    return { url: `${this.#deps.webOrigin}/link#token=${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** On the new device: checks the link and starts the passkey creation for its owner. */
  async start(token: string): Promise<CeremonyStart> {
    const tokenHash = sha256Hex(token);
    const userId = await this.#deps.repo.deviceLinkOwner(tokenHash);
    if (userId === undefined) throw new InvalidDeviceLinkError();
    const ceremony = await this.#deps.webauthn.registrationOptions({
      userId,
      userName: await this.#deps.repo.displayName(userId),
      // The browser refuses an authenticator that already holds one of this user's passkeys.
      exclude: await this.#deps.repo.listPasskeyRefs(userId),
    });
    return startCeremony(this.#deps.flows, ceremony, {
      kind: 'device-link',
      challenge: ceremony.challenge,
      userId,
      tokenHash,
    });
  }

  /** Stores the new passkey and signs the new device in; sensitive actions still ask for a re-authentication. */
  async finish(
    flowId: string,
    name: string,
    credential: RegistrationCredential,
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const flow = await takeCeremony(this.#deps.flows, flowId, 'device-link');
    const passkey = await this.#deps.webauthn.verifyRegistration(credential, flow.challenge);
    const draft = draftSession('device-link', this.#deps.policy, this.#now(), false);
    const sessionId = await this.#deps.repo.addDeviceFromLink(
      { tokenHash: flow.tokenHash, userId: flow.userId, passkey: { ...passkey, name }, session: draft.row },
      client,
    );
    return { token: draft.token, sessionId, expiresAt: draft.row.expiresAt };
  }
}
