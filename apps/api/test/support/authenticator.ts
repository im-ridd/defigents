import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { AuthenticationCredential, RegistrationCredential } from '@defigents/api-contract';
import { z } from 'zod';
import { encodeCbor } from './cbor.ts';

/**
 * Software passkey authenticator for tests: behaves like a synced platform passkey
 * (ES256, user verification, backed up), with "none" attestation. It lets the tests drive
 * the real WebAuthn verification end to end without a browser.
 */
const creationOptions = z.object({
  challenge: z.string(),
  rp: z.object({ id: z.string().optional() }),
  user: z.object({ id: z.string() }),
});
const requestOptions = z.object({
  challenge: z.string(),
  allowCredentials: z.array(z.object({ id: z.string() })).optional(),
});

interface StoredCredential {
  id: Uint8Array;
  privateKey: KeyObject;
  userHandle: string;
  counter: number;
}

// Flags: UP (user present) | UV (user verified) | BE (backup eligible) | BS (backed up).
const FLAGS_ASSERTION = 0x01 | 0x04 | 0x08 | 0x10;
const FLAG_ATTESTED_DATA = 0x40;

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

function coseKey(publicKey: KeyObject): Uint8Array {
  const jwk = publicKey.export({ format: 'jwk' });
  if (!jwk.x || !jwk.y) throw new Error('not an EC key');
  // kty: EC2 (2), alg: ES256 (-7), crv: P-256 (1), x, y.
  return encodeCbor(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, 'base64url')],
      [-3, Buffer.from(jwk.y, 'base64url')],
    ]),
  );
}

export class SoftAuthenticator {
  readonly #origin: string;
  readonly #rpId: string;
  readonly #credentials: StoredCredential[] = [];

  constructor(origin: string, rpId: string) {
    this.#origin = origin;
    this.#rpId = rpId;
  }

  get credentialIds(): string[] {
    return this.#credentials.map((c) => b64url(c.id));
  }

  /** navigator.credentials.create() */
  register(rawOptions: unknown): RegistrationCredential {
    const options = creationOptions.parse(rawOptions);
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const id = randomBytes(32);
    this.#credentials.push({ id, privateKey, userHandle: options.user.id, counter: 0 });

    const clientDataJSON = this.#clientData('webauthn.create', options.challenge);
    const credentialIdLength = Buffer.alloc(2);
    credentialIdLength.writeUInt16BE(id.length);
    const authData = Buffer.concat([
      sha256(options.rp.id ?? this.#rpId),
      Buffer.from([FLAGS_ASSERTION | FLAG_ATTESTED_DATA]),
      uint32(0),
      Buffer.alloc(16), // AAGUID: unknown provider
      credentialIdLength,
      id,
      coseKey(publicKey),
    ]);
    const attestationObject = encodeCbor({ fmt: 'none', attStmt: {}, authData });
    return {
      id: b64url(id),
      rawId: b64url(id),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(attestationObject),
        transports: ['internal', 'hybrid'],
      },
    };
  }

  /**
   * navigator.credentials.get() with the first matching (or the given) credential.
   * `origin` simulates a phishing page that relays the challenge.
   */
  authenticate(rawOptions: unknown, credentialId?: string, origin = this.#origin): AuthenticationCredential {
    const options = requestOptions.parse(rawOptions);
    const allowed = new Set(options.allowCredentials?.map((c) => c.id));
    const credential = this.#credentials.find((c) => {
      const id = b64url(c.id);
      return (credentialId === undefined || id === credentialId) && (allowed.size === 0 || allowed.has(id));
    });
    if (!credential) throw new Error('no matching credential on this authenticator');

    const clientDataJSON = this.#clientData('webauthn.get', options.challenge, origin);
    const authData = Buffer.concat([sha256(this.#rpId), Buffer.from([FLAGS_ASSERTION]), uint32(credential.counter)]);
    const signature = sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), credential.privateKey);
    return {
      id: b64url(credential.id),
      rawId: b64url(credential.id),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        userHandle: credential.userHandle,
      },
    };
  }

  #clientData(type: string, challenge: string, origin = this.#origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }
}
