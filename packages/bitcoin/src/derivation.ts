import { DomainError } from '@defigents/core';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/legacy';
import { sha256 } from '@noble/hashes/sha2';
import { bech32, bech32m, createBase58check } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { BITCOIN, LITECOIN, type ScriptType, type UtxoNetwork } from './network.ts';

export type { ScriptType } from './network.ts';

/**
 * Local derivation of receive and change addresses from an extended public key (BIP32).
 * The key never leaves the app: only the derived addresses are sent to the data provider.
 * Supported: xpub, ypub (P2SH-P2WPKH), zpub (P2WPKH), and Litecoin's Ltub and Mtub. Many wallets
 * export every account as `xpub` (Ledger Live, Sparrow, Trezor Suite): native SegWit and Taproot
 * keys too, so an `xpub` is read as every script type and the ones with transactions count. The
 * network says how addresses are written (Bitcoin by default).
 */

export class InvalidExtendedKeyError extends DomainError {
  readonly code = 'INVALID_EXTENDED_KEY';
}

const base58check = createBase58check(sha256);

function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

function withVersion(version: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length + 1);
  out[0] = version;
  out.set(payload, 1);
  return out;
}

/** BIP86 key-path-only Taproot output key: the internal key (even Y) tweaked by its own hash. */
function taprootOutputKey(publicKey: Uint8Array): Uint8Array {
  const x = publicKey.slice(1);
  const internal = secp256k1.ProjectivePoint.fromHex(new Uint8Array([0x02, ...x]));
  const tweak = BigInt(`0x${Buffer.from(schnorr.utils.taggedHash('TapTweak', x)).toString('hex')}`);
  return internal.add(secp256k1.ProjectivePoint.BASE.multiply(tweak)).toRawBytes(true).slice(1);
}

/** Address of a compressed public key for a script type, written for the network. */
export function addressFor(publicKey: Uint8Array, script: ScriptType, network: UtxoNetwork = BITCOIN): string {
  const keyHash = hash160(publicKey);
  switch (script) {
    case 'p2pkh':
      return base58check.encode(withVersion(network.p2pkh, keyHash));
    case 'p2sh-p2wpkh': {
      // Redeem script: OP_0 <20-byte key hash>.
      const redeem = new Uint8Array([0x00, 0x14, ...keyHash]);
      return base58check.encode(withVersion(network.p2sh, hash160(redeem)));
    }
    case 'p2wpkh':
      return bech32.encode(network.hrp, [0, ...bech32.toWords(keyHash)]);
    case 'p2tr':
      return bech32m.encode(network.hrp, [1, ...bech32m.toWords(taprootOutputKey(publicKey))]);
  }
}

export interface AccountKey {
  readonly script: ScriptType;
  /** Derives the address at `m/.../branch/index` (branch 0 = receive, 1 = change). */
  address(branch: 0 | 1, index: number): string;
}

/** An account key of the network (Bitcoin's by default): the text starts with one of its prefixes. */
export function isExtendedKey(text: string, network: UtxoNetwork = BITCOIN): boolean {
  return Object.keys(network.keys).some((prefix) => text.startsWith(prefix));
}

/**
 * Parses an account-level extended public key (checksum included): one account per script type
 * it may stand for (several for `xpub`, see above).
 */
export function accountKeys(text: string, network: UtxoNetwork = BITCOIN): AccountKey[] {
  const spec = network.keys[text.slice(0, 4)];
  if (!spec) throw new InvalidExtendedKeyError('unsupported extended public key');
  let key: HDKey;
  try {
    key = HDKey.fromExtendedKey(text, { public: spec.public, private: 0 });
  } catch (error) {
    throw new InvalidExtendedKeyError('invalid extended public key', { cause: error });
  }
  const branches = [key.deriveChild(0), key.deriveChild(1)] as const;
  return spec.scripts.map((script) => ({
    script,
    address: (branch, index) => {
      const publicKey = branches[branch].deriveChild(index).publicKey;
      if (!publicKey) throw new InvalidExtendedKeyError('derivation failed');
      return addressFor(publicKey, script, network);
    },
  }));
}

/** True when `text` is a mainnet address of the network with a valid checksum (base58check, bech32 or bech32m). */
export function isValidUtxoAddress(text: string, network: UtxoNetwork): boolean {
  try {
    const lower = text.toLowerCase();
    if (!lower.startsWith(`${network.hrp}1`)) {
      const payload = base58check.decode(text);
      return payload.length === 21 && network.base58.has(payload[0] ?? -1);
    }
    // SegWit v0 uses bech32, Taproot (v1) uses bech32m: the checksum differs.
    const bech = lower as `${string}1${string}`;
    if (lower.startsWith(`${network.hrp}1q`)) {
      const decoded = bech32.decode(bech);
      return decoded.prefix === network.hrp && decoded.words[0] === 0;
    }
    if (lower.startsWith(`${network.hrp}1p`)) {
      const decoded = bech32m.decode(bech);
      return decoded.prefix === network.hrp && decoded.words[0] === 1;
    }
    return false;
  } catch {
    return false;
  }
}

/** True when `text` is a mainnet Bitcoin address with a valid checksum. */
export function isValidBitcoinAddress(text: string): boolean {
  return /^(1|3|bc1)/i.test(text) && isValidUtxoAddress(text, BITCOIN);
}

/** True when `text` is a mainnet Litecoin address with a valid checksum (`L…`, `M…`, `ltc1…`). */
export function isValidLitecoinAddress(text: string): boolean {
  return /^(L|M|ltc1)/i.test(text) && isValidUtxoAddress(text, LITECOIN);
}

/** A wallet of the network as the user may paste it: an address or a supported extended public key. */
function isValidWallet(text: string, network: UtxoNetwork, isAddress: (text: string) => boolean): boolean {
  if (!isExtendedKey(text, network)) return isAddress(text);
  try {
    accountKeys(text, network);
    return true;
  } catch {
    return false;
  }
}

/** A Bitcoin wallet as the user may paste it: an address or a supported extended public key. */
export function isValidBitcoinWallet(text: string): boolean {
  return isValidWallet(text, BITCOIN, isValidBitcoinAddress);
}

/** A Litecoin wallet: an address, or an account key (`Ltub`, `Mtub`, or a Bitcoin prefix). */
export function isValidLitecoinWallet(text: string): boolean {
  return isValidWallet(text, LITECOIN, isValidLitecoinAddress);
}
