import type { AuthenticationCredential, RegistrationCredential } from '@defigents/api-contract';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { PasskeyRejectedError } from '../errors.ts';
import { uuidToBytes } from './crypto.ts';

/**
 * Adapter around SimpleWebAuthn: the only module that knows the library (ADR 0006).
 * Policy: discoverable credentials (passkeys) and user verification (biometrics/PIN) required.
 */
export interface RelyingParty {
  /** Domain of the web app, e.g. `localhost` or `app.example.com`. */
  id: string;
  name: string;
  /** Exact origin the browser reports, e.g. `https://app.example.com`. */
  origin: string;
}

export interface CredentialRef {
  id: string;
  transports: string[];
}

export interface StoredPasskey extends CredentialRef {
  /** COSE public key, base64url. */
  publicKey: string;
  counter: number;
}

export interface VerifiedPasskey extends StoredPasskey {
  deviceType: string;
  backedUp: boolean;
}

export interface Ceremony {
  options: Record<string, unknown>;
  challenge: string;
}

const TIMEOUT_MS = 120_000;

/**
 * COSE algorithms accepted for new passkeys: EdDSA (-8), ES256 (-7), RS256 (-257).
 * Explicit, so the policy does not change silently with library upgrades.
 */
const SUPPORTED_ALGORITHMS = [-8, -7, -257];

function toRegistrationResponse(credential: RegistrationCredential): RegistrationResponseJSON {
  const { transports } = credential.response;
  return {
    id: credential.id,
    rawId: credential.rawId,
    type: credential.type,
    ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
    response: {
      clientDataJSON: credential.response.clientDataJSON,
      attestationObject: credential.response.attestationObject,
      ...(transports ? { transports } : {}),
    },
    // Client extension outputs are not used by the verification.
    clientExtensionResults: {},
  };
}

function toAuthenticationResponse(credential: AuthenticationCredential): AuthenticationResponseJSON {
  const { userHandle } = credential.response;
  return {
    id: credential.id,
    rawId: credential.rawId,
    type: credential.type,
    ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
    response: {
      clientDataJSON: credential.response.clientDataJSON,
      authenticatorData: credential.response.authenticatorData,
      signature: credential.response.signature,
      ...(userHandle ? { userHandle } : {}),
    },
    clientExtensionResults: {},
  };
}

function rejected(error: unknown): PasskeyRejectedError {
  return new PasskeyRejectedError(undefined, { cause: error });
}

export class WebAuthn {
  readonly #rp: RelyingParty;

  constructor(rp: RelyingParty) {
    this.#rp = rp;
  }

  async registrationOptions(input: { userId: string; userName: string; exclude: CredentialRef[] }): Promise<Ceremony> {
    const options = await generateRegistrationOptions({
      rpName: this.#rp.name,
      rpID: this.#rp.id,
      userID: uuidToBytes(input.userId),
      userName: input.userName,
      userDisplayName: input.userName,
      timeout: TIMEOUT_MS,
      attestationType: 'none',
      excludeCredentials: input.exclude.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
    });
    return { options: { ...options }, challenge: options.challenge };
  }

  async verifyRegistration(credential: RegistrationCredential, challenge: string): Promise<VerifiedPasskey> {
    const result = await verifyRegistrationResponse({
      response: toRegistrationResponse(credential),
      expectedChallenge: challenge,
      expectedOrigin: this.#rp.origin,
      expectedRPID: this.#rp.id,
      requireUserVerification: true,
      supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
    }).catch((error: unknown) => {
      throw rejected(error);
    });
    if (!result.verified) throw new PasskeyRejectedError();
    const info = result.registrationInfo;
    return {
      id: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter,
      transports: info.credential.transports ?? credential.response.transports ?? [],
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
    };
  }

  /** `allow` empty = any passkey of this site (usernameless login). */
  async authenticationOptions(allow: CredentialRef[] = []): Promise<Ceremony> {
    const options = await generateAuthenticationOptions({
      rpID: this.#rp.id,
      timeout: TIMEOUT_MS,
      userVerification: 'required',
      allowCredentials: allow.map((c) => ({ id: c.id, transports: c.transports })),
    });
    return { options: { ...options }, challenge: options.challenge };
  }

  /** Verifies the signature against the stored key; returns the new signature counter. */
  async verifyAuthentication(
    credential: AuthenticationCredential,
    challenge: string,
    stored: StoredPasskey,
  ): Promise<number> {
    const result = await verifyAuthenticationResponse({
      response: toAuthenticationResponse(credential),
      expectedChallenge: challenge,
      expectedOrigin: this.#rp.origin,
      expectedRPID: this.#rp.id,
      requireUserVerification: true,
      credential: {
        id: stored.id,
        publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
        counter: stored.counter,
        transports: stored.transports,
      },
    }).catch((error: unknown) => {
      throw rejected(error);
    });
    if (!result.verified) throw new PasskeyRejectedError();
    return result.authenticationInfo.newCounter;
  }
}
