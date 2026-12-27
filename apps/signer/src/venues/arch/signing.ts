import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha2';
import { toHex, wipe } from '../../keys/bytes.ts';
import { ascii, fromHex, join, u32, u64, u8 } from './wire.ts';

/**
 * Arch's two signatures (ADR 0060). A trading key signs a digest with BIP-340. The wallet's own key
 * signs text, as Bitcoin wallets do: BIP-322 "simple" for its Taproot address, transactions included.
 */

const ORDER = secp256k1.CURVE.n;
const { ProjectivePoint } = secp256k1;

/** sha256(sha256(tag) ‖ sha256(tag) ‖ data), of BIP-340 and of the exchange's messages. */
export function taggedHash(tag: string, ...data: readonly Uint8Array[]): Uint8Array {
  const prefix = sha256(ascii(tag));
  return sha256(join(prefix, prefix, ...data));
}

const doubleHash = (data: Uint8Array): Uint8Array => sha256(sha256(data));
const numberOf = (bytes: Uint8Array): bigint => BigInt(`0x${toHex(bytes)}`);
const tweakOf = (internalKey: string): bigint => numberOf(taggedHash('TapTweak', fromHex(internalKey))) % ORDER;

/** The key a Taproot address shows for an internal key that has no scripts. */
export function outputKey(internalKey: string): string {
  const point = ProjectivePoint.fromHex(`02${internalKey}`).add(ProjectivePoint.BASE.multiply(tweakOf(internalKey)));
  return toHex(point.toRawBytes(true).subarray(1));
}

/** What a BIP-322 "simple" proof of the text signs, with the default sighash of Taproot. */
export function textDigest(internalKey: string, text: string): Uint8Array {
  const script = join(u8(0x51), u8(32), fromHex(outputKey(internalKey)));
  const scriptPubKey = join(u8(script.length), script);
  const input = join(u8(0), u8(32), taggedHash('BIP0322-signed-message', ascii(text)));
  // The proof's first transaction holds the text; the second, the one signed, spends it.
  const holds = doubleHash(
    join(
      ...[u32(0), u8(1), new Uint8Array(32), u32(0xffffffff), u8(input.length), input, u32(0)],
      ...[u8(1), u64(0), scriptPubKey, u32(0)],
    ),
  );
  return taggedHash(
    'TapSighash',
    ...[u8(0), u8(0), u32(0), u32(0)],
    sha256(join(holds, u32(0))),
    sha256(u64(0)),
    sha256(scriptPubKey),
    sha256(u32(0)),
    sha256(join(u64(0), u8(1), u8(0x6a))),
    ...[u8(0), u32(0)],
  );
}

/** The wallet's signature of a text, 128 hex characters. */
export function signText(privateKey: Uint8Array, text: string): string {
  const internalKey = toHex(schnorr.getPublicKey(privateKey));
  const secret = numberOf(privateKey);
  const even = secp256k1.getPublicKey(privateKey, true)[0] === 2 ? secret : ORDER - secret;
  const tweaked = fromHex(((even + tweakOf(internalKey)) % ORDER).toString(16).padStart(64, '0'));
  try {
    return toHex(schnorr.sign(textDigest(internalKey, text), tweaked));
  } finally {
    wipe(tweaked);
  }
}

/** A trading key's signature of a digest, 128 hex characters. */
export const signDigest = (privateKey: Uint8Array, digest: Uint8Array): string =>
  toHex(schnorr.sign(digest, privateKey));
