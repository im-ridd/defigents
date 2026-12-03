import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { DomainError } from '@defigents/core';

/**
 * Sealed boxes (ADR 0027): anyone with the public key can seal, only the private key opens. An
 * ephemeral X25519 key per box, HKDF-SHA256 over the shared secret, AES-256-GCM with associated
 * data that binds the box to its place (`tenant:account`). Format:
 * `v1.<key id>.<ephemeral public key>.<nonce>.<ciphertext + tag>`, base64url parts.
 */
export class SealedBoxError extends DomainError {
  readonly code = 'SEALED_BOX';
}

const VERSION = 'v1';
const INFO = Buffer.from('defigents sealed box v1');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const fromB64 = (text: string): Buffer => Buffer.from(text, 'base64url');

function publicKeyOf(base64: string): KeyObject {
  try {
    return createPublicKey({ key: fromB64(base64), format: 'der', type: 'spki' });
  } catch (error) {
    throw new SealedBoxError('invalid public key', { cause: error });
  }
}

function privateKeyOf(base64: string): KeyObject {
  try {
    return createPrivateKey({ key: fromB64(base64), format: 'der', type: 'pkcs8' });
  } catch (error) {
    throw new SealedBoxError('invalid private key', { cause: error });
  }
}

function rawPublic(key: KeyObject): Buffer {
  return key.export({ format: 'der', type: 'spki' });
}

/** Short id of a public key (first 8 bytes of its hash): which key sealed a box. */
export function keyId(publicKey: string): string {
  return createHash('sha256')
    .update(rawPublic(publicKeyOf(publicKey)))
    .digest('hex')
    .slice(0, 16);
}

function boxKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

export function seal(publicKey: string, plaintext: string, associatedData: string): string {
  const recipient = publicKeyOf(publicKey);
  const ephemeral = generateKeyPairSync('x25519');
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const ephemeralRaw = rawPublic(ephemeral.publicKey);
  const key = boxKey(shared, ephemeralRaw, rawPublic(recipient));
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(associatedData));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return [VERSION, keyId(publicKey), b64(ephemeralRaw), b64(nonce), b64(body)].join('.');
}

/** Opens a box sealed for this key pair; any tampering, other place or other key fails. */
export function open(privateKey: string, box: string, associatedData: string): string {
  const [version, id, ephemeralText, nonceText, bodyText, ...rest] = box.split('.');
  if (version !== VERSION || !id || !ephemeralText || !nonceText || !bodyText || rest.length > 0) {
    throw new SealedBoxError('not a sealed box');
  }
  const own = privateKeyOf(privateKey);
  const ownPublic = createPublicKey(own);
  if (keyId(b64(rawPublic(ownPublic))) !== id) throw new SealedBoxError('sealed for another key');
  const ephemeralRaw = fromB64(ephemeralText);
  const shared = diffieHellman({ privateKey: own, publicKey: publicKeyOf(ephemeralText) });
  const key = boxKey(shared, ephemeralRaw, rawPublic(ownPublic));
  const body = fromB64(bodyText);
  if (body.length < TAG_BYTES) throw new SealedBoxError('not a sealed box');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, fromB64(nonceText), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(associatedData));
    decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_BYTES)), decipher.final()]).toString(
      'utf8',
    );
  } catch (error) {
    throw new SealedBoxError('box does not open', { cause: error });
  }
}

/** Where an exchange account's sealed credentials belong (ADR 0027): moved elsewhere, they do not open. */
export function credentialsPlace(tenantId: string, accountId: string): string {
  return `${tenantId}:${accountId}`;
}

/** A new key pair, both halves as base64url DER (SPKI public, PKCS#8 private). */
export function generateSealKeys(): { publicKey: string; privateKey: string } {
  const pair = generateKeyPairSync('x25519');
  return {
    publicKey: b64(pair.publicKey.export({ format: 'der', type: 'spki' })),
    privateKey: b64(pair.privateKey.export({ format: 'der', type: 'pkcs8' })),
  };
}

/** True when the private key belongs to the public key (checked at the worker's start). */
export function keysMatch(publicKey: string, privateKey: string): boolean {
  return b64(rawPublic(createPublicKey(privateKeyOf(privateKey)))) === b64(rawPublic(publicKeyOf(publicKey)));
}
