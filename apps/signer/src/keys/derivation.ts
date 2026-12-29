import { createHmac } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { base58 } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { toHex, wipe } from './bytes.ts';

/**
 * Standard derivation paths (ADR 0039), so an exported phrase finds the same addresses in other
 * wallets: MetaMask's first EVM account, Phantom's first Solana account and the first Taproot account
 * of a Bitcoin wallet (BIP-86), which is the wallet's account on Arch (ADR 0060).
 */
export const EVM_PATH = "m/44'/60'/0'/0/0";
export const SOLANA_PATH = "m/44'/501'/0'/0'";
export const TAPROOT_PATH = "m/86'/0'/0'/0/0";

/** The accounts after the first, as MetaMask and Phantom number them: 0 is the first. */
const evmPathAt = (index: number): string => `m/44'/60'/0'/0/${String(index)}`;
const solanaPathAt = (index: number): string => `m/44'/501'/${String(index)}'/0'`;

const HARDENED = 0x80000000;
const ED25519_CURVE = Buffer.from('ed25519 seed');

/** EIP-55 mixed-case checksum of a 20-byte address given as 40 hex characters. */
export function toChecksumAddress(hex40: string): string {
  const lower = hex40.toLowerCase().replace(/^0x/u, '');
  if (!/^[0-9a-f]{40}$/u.test(lower)) throw new RangeError('not a 20-byte hex address');
  const hash = toHex(keccak_256(new TextEncoder().encode(lower)));
  let out = '0x';
  for (let i = 0; i < lower.length; i++) {
    const char = lower.charAt(i);
    out += Number.parseInt(hash.charAt(i), 16) >= 8 ? char.toUpperCase() : char;
  }
  return out;
}

export function isValidEvmPrivateKey(key: Uint8Array): boolean {
  return key.length === 32 && secp256k1.utils.isValidPrivateKey(key);
}

export function evmAddressFromPrivateKey(privateKey: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(privateKey, false);
  return toChecksumAddress(toHex(keccak_256(publicKey.subarray(1)).subarray(12)));
}

function secp256k1KeyFromSeed(seed: Uint8Array, path: string): Uint8Array {
  const root = HDKey.fromMasterSeed(seed);
  const node = root.derive(path);
  try {
    if (!node.privateKey) throw new Error('derivation produced no private key');
    return Uint8Array.from(node.privateKey);
  } finally {
    node.wipePrivateData();
    root.wipePrivateData();
  }
}

/** The private key of the first MetaMask account of a BIP-39 seed. */
export const evmPrivateKeyFromSeed = (seed: Uint8Array): Uint8Array => secp256k1KeyFromSeed(seed, EVM_PATH);

/** The private key of MetaMask's account number `index` of a BIP-39 seed. */
export const evmPrivateKeyAt = (seed: Uint8Array, index: number): Uint8Array =>
  secp256k1KeyFromSeed(seed, evmPathAt(index));

/** The private key of the first Taproot account of a BIP-39 seed. */
export const archPrivateKeyFromSeed = (seed: Uint8Array): Uint8Array => secp256k1KeyFromSeed(seed, TAPROOT_PATH);

/** An account on Arch is a Taproot internal key: the x coordinate of the public key, 64 hex characters. */
export const archAddressFromPrivateKey = (privateKey: Uint8Array): string => toHex(schnorr.getPublicKey(privateKey));

function hmacSha512(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac('sha512', key).update(data).digest();
}

function parseHardenedPath(path: string): number[] {
  const [root, ...segments] = path.split('/');
  if (root !== 'm' || segments.some((s) => !/^\d+'$/u.test(s))) {
    throw new RangeError('ed25519 derivation needs a fully hardened path');
  }
  return segments.map((s) => Number.parseInt(s, 10));
}

/** SLIP-0010 ed25519 derivation (only hardened steps exist on this curve): the 32-byte private seed. */
export function slip10Ed25519(seed: Uint8Array, path: string): Uint8Array {
  let digest = hmacSha512(ED25519_CURVE, seed);
  for (const index of parseHardenedPath(path)) {
    const data = Buffer.alloc(37);
    digest.copy(data, 1, 0, 32);
    data.writeUInt32BE((index + HARDENED) >>> 0, 33);
    const next = hmacSha512(digest.subarray(32), data);
    wipe(digest, data);
    digest = next;
  }
  const key = Uint8Array.from(digest.subarray(0, 32));
  wipe(digest);
  return key;
}

/** The 32-byte ed25519 private seed of the first Phantom account of a BIP-39 seed. */
export function solanaSeedFromSeed(seed: Uint8Array): Uint8Array {
  return slip10Ed25519(seed, SOLANA_PATH);
}

/** The private seed of Phantom's account number `index` of a BIP-39 seed. */
export const solanaSeedAt = (seed: Uint8Array, index: number): Uint8Array => slip10Ed25519(seed, solanaPathAt(index));

export function solanaPublicKey(privateSeed: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(privateSeed);
}

/** A Solana address is the base58 of the ed25519 public key. */
export function solanaAddressFromSeed(privateSeed: Uint8Array): string {
  return base58.encode(solanaPublicKey(privateSeed));
}
