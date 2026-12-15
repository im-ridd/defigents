import { argon2, randomBytes } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { wipe } from './bytes.ts';
import { EnvelopeError, WeakPassphraseError, WrongPassphraseError } from './errors.ts';

/**
 * Envelope encryption of the managed wallets (ADR 0039, 0041):
 * - the platform key (KEK) comes from the operator's passphrase through Argon2id;
 * - every wallet has its own random data key (DEK), sealed with the KEK;
 * - the DEK seals the wallet's secret.
 * XChaCha20-Poly1305 with random 24-byte nonces; the associated data binds every sealed value to its
 * place, so a value copied to another row or another role does not open.
 * Sealed format: `v1.<nonce>.<ciphertext and tag>`, base64url parts.
 */

export interface KdfParams {
  algorithm: 'argon2id';
  /** Memory in KiB. */
  memoryKiB: number;
  passes: number;
  parallelism: number;
}

/** About one second and 256 MiB on the VPS, paid once per unlock. */
export const DEFAULT_KDF: KdfParams = { algorithm: 'argon2id', memoryKiB: 262_144, passes: 3, parallelism: 4 };
/**
 * Bounds accepted when reading stored parameters: never weaker than OWASP's minimum, never absurd.
 * The algorithm itself is checked by the schema that reads the stored record.
 */
const KDF_BOUNDS = { memoryKiB: [19_456, 1_048_576], passes: [2, 10], parallelism: [1, 16] } as const;
export const MIN_PASSPHRASE_LENGTH = 16;

const VERSION = 'v1';
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 24;
const CHECK_TEXT = new TextEncoder().encode('defigents platform key v1');
const CHECK_PLACE = 'platform-check';

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const fromB64 = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'base64url'));

function within(value: number, [min, max]: readonly [number, number]): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function isAcceptableKdf(params: KdfParams): boolean {
  return (
    within(params.memoryKiB, KDF_BOUNDS.memoryKiB) &&
    within(params.passes, KDF_BOUNDS.passes) &&
    within(params.parallelism, KDF_BOUNDS.parallelism)
  );
}

/** Derives the 32-byte platform key; the passphrase is NFKC-normalized so every keyboard types the same bytes. */
export async function deriveKek(passphrase: string, salt: Uint8Array, params: KdfParams): Promise<Uint8Array> {
  if (!isAcceptableKdf(params)) throw new EnvelopeError('key derivation parameters out of bounds');
  const message = Buffer.from(passphrase.normalize('NFKC'), 'utf8');
  try {
    const key = await new Promise<Buffer>((resolve, reject) => {
      argon2(
        params.algorithm,
        {
          message,
          nonce: salt,
          memory: params.memoryKiB,
          passes: params.passes,
          parallelism: params.parallelism,
          tagLength: KEY_BYTES,
        },
        (error, derived) => {
          if (error) reject(error);
          else resolve(derived);
        },
      );
    });
    return Uint8Array.from(key);
  } finally {
    wipe(message);
  }
}

const encoder = new TextEncoder();

export function seal(key: Uint8Array, plaintext: Uint8Array, place: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const body = xchacha20poly1305(key, nonce, encoder.encode(place)).encrypt(plaintext);
  return [VERSION, b64(nonce), b64(body)].join('.');
}

export function open(key: Uint8Array, sealed: string, place: string): Uint8Array {
  const [version, nonceText, bodyText, ...rest] = sealed.split('.');
  if (version !== VERSION || !nonceText || !bodyText || rest.length > 0) throw new EnvelopeError('not a sealed value');
  const nonce = fromB64(nonceText);
  if (nonce.length !== NONCE_BYTES) throw new EnvelopeError('not a sealed value');
  try {
    return xchacha20poly1305(key, nonce, encoder.encode(place)).decrypt(fromB64(bodyText));
  } catch (error) {
    throw new EnvelopeError('sealed value does not open', { cause: error });
  }
}

/** What the database keeps about the platform key (ADR 0041): never the key or the passphrase. */
export interface PlatformKeyRecord {
  salt: string;
  kdf: KdfParams;
  /** A known text sealed with the key: tells a wrong passphrase from a right one. */
  checkValue: string;
}

export function assertPassphraseStrength(passphrase: string): void {
  if (passphrase.normalize('NFKC').trim().length < MIN_PASSPHRASE_LENGTH) {
    throw new WeakPassphraseError(`the passphrase needs at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
}

/** First start: a new salt, the platform key and its check value. */
export async function createPlatformKey(
  passphrase: string,
  kdf: KdfParams = DEFAULT_KDF,
): Promise<{ record: PlatformKeyRecord; kek: Uint8Array }> {
  assertPassphraseStrength(passphrase);
  const salt = randomBytes(SALT_BYTES);
  const kek = await deriveKek(passphrase, salt, kdf);
  return { record: { salt: b64(salt), kdf, checkValue: seal(kek, CHECK_TEXT, CHECK_PLACE) }, kek };
}

/** Unlock: the platform key when the passphrase is right, otherwise `WrongPassphraseError`. */
export async function openPlatformKey(passphrase: string, record: PlatformKeyRecord): Promise<Uint8Array> {
  const kek = await deriveKek(passphrase, fromB64(record.salt), record.kdf);
  try {
    open(kek, record.checkValue, CHECK_PLACE);
    return kek;
  } catch (error) {
    wipe(kek);
    throw new WrongPassphraseError('wrong passphrase', { cause: error });
  }
}

/** A managed wallet's key material as stored: its sealed DEK and its sealed secret. */
export interface SealedWalletKey {
  dek: string;
  secret: string;
}

/** Where a wallet's sealed values belong (`tenant:wallet`, ADR 0039). */
export function walletPlace(tenantId: string, walletId: string): string {
  return `${tenantId}:${walletId}`;
}

/**
 * Where a trading key's sealed values belong (ADR 0042): its wallet, venue, network and address, so
 * a key copied to another wallet, venue or row does not open.
 */
export function venueKeyPlace(
  tenantId: string,
  walletId: string,
  venue: string,
  network: string,
  address: string,
): string {
  return `venue:${tenantId}:${walletId}:${venue}:${network}:${address}`;
}

const dekPlace = (place: string): string => `dek:${place}`;
const secretPlace = (place: string): string => `secret:${place}`;

export function sealWalletSecret(kek: Uint8Array, place: string, plaintext: Uint8Array): SealedWalletKey {
  const dek = randomBytes(KEY_BYTES);
  try {
    return { dek: seal(kek, dek, dekPlace(place)), secret: seal(dek, plaintext, secretPlace(place)) };
  } finally {
    wipe(dek);
  }
}

export function openWalletSecret(kek: Uint8Array, place: string, sealed: SealedWalletKey): Uint8Array {
  const dek = open(kek, sealed.dek, dekPlace(place));
  try {
    return open(dek, sealed.secret, secretPlace(place));
  } finally {
    wipe(dek);
  }
}

/** Passphrase change (ADR 0041): only the DEKs are sealed again, the secrets stay as they are. */
export function rewrapDek(oldKek: Uint8Array, newKek: Uint8Array, place: string, sealedDek: string): string {
  const dek = open(oldKek, sealedDek, dekPlace(place));
  try {
    return seal(newKek, dek, dekPlace(place));
  } finally {
    wipe(dek);
  }
}
