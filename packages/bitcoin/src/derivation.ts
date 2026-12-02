import { DomainError } from '@defigents/core';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/legacy';
import { sha256 } from '@noble/hashes/sha2';
import { bech32, bech32m, createBase58check } from '@scure/base';
import { HDKey } from '@scure/bip32';

/**
 * Local derivation of receive and change addresses from an extended public key (BIP32).
 * The key never leaves the app: only the derived addresses are sent to the data provider.
 * Supported: xpub, ypub (P2SH-P2WPKH), zpub (P2WPKH). Many wallets export every account as `xpub`
 * (Ledger Live, Sparrow, Trezor Suite): native SegWit and Taproot keys too, so an `xpub` is read as
 * every script type and the ones with transactions count.
 */
export type ScriptType = 'p2pkh' | 'p2sh-p2wpkh' | 'p2wpkh' | 'p2tr';

export class InvalidExtendedKeyError extends DomainError {
  readonly code = 'INVALID_EXTENDED_KEY';
}

const base58check = createBase58check(sha256);

const VERSIONS: Readonly<Record<string, { public: number; scripts: readonly ScriptType[] }>> = {
  // Most used first: the ambiguous prefix is most often a SegWit account nowadays.
  xpub: { public: 0x0488b21e, scripts: ['p2wpkh', 'p2pkh', 'p2tr', 'p2sh-p2wpkh'] },
  ypub: { public: 0x049d7cb2, scripts: ['p2sh-p2wpkh'] },
  zpub: { public: 0x04b24746, scripts: ['p2wpkh'] },
};

const P2PKH_VERSION = 0x00;
const P2SH_VERSION = 0x05;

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

/** Address of a compressed public key for a script type. */
export function addressFor(publicKey: Uint8Array, script: ScriptType): string {
  const keyHash = hash160(publicKey);
  switch (script) {
    case 'p2pkh':
      return base58check.encode(withVersion(P2PKH_VERSION, keyHash));
    case 'p2sh-p2wpkh': {
      // Redeem script: OP_0 <20-byte key hash>.
      const redeem = new Uint8Array([0x00, 0x14, ...keyHash]);
      return base58check.encode(withVersion(P2SH_VERSION, hash160(redeem)));
    }
    case 'p2wpkh':
      return bech32.encode('bc', [0, ...bech32.toWords(keyHash)]);
    case 'p2tr':
      return bech32m.encode('bc', [1, ...bech32m.toWords(taprootOutputKey(publicKey))]);
  }
}

export interface AccountKey {
  readonly script: ScriptType;
  /** Derives the address at `m/.../branch/index` (branch 0 = receive, 1 = change). */
  address(branch: 0 | 1, index: number): string;
}

export function isExtendedKey(text: string): boolean {
  return /^[xyz]pub/.test(text);
}

/**
 * Parses an account-level extended public key (checksum included): one account per script type
 * it may stand for (several for `xpub`, see above).
 */
export function accountKeys(text: string): AccountKey[] {
  const spec = VERSIONS[text.slice(0, 4)];
  if (!spec) throw new InvalidExtendedKeyError('unsupported extended public key (xpub, ypub or zpub needed)');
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
      return addressFor(publicKey, script);
    },
  }));
}

/** True when `text` is a mainnet Bitcoin address with a valid checksum (base58check, bech32 or bech32m). */
export function isValidBitcoinAddress(text: string): boolean {
  try {
    if (/^[13]/.test(text)) {
      const payload = base58check.decode(text);
      return payload.length === 21 && (payload[0] === P2PKH_VERSION || payload[0] === P2SH_VERSION);
    }
    const lower = text.toLowerCase() as `${string}1${string}`;
    // SegWit v0 uses bech32, Taproot (v1) uses bech32m: the checksum differs.
    if (lower.startsWith('bc1q')) {
      const decoded = bech32.decode(lower);
      return decoded.prefix === 'bc' && decoded.words[0] === 0;
    }
    if (lower.startsWith('bc1p')) {
      const decoded = bech32m.decode(lower);
      return decoded.prefix === 'bc' && decoded.words[0] === 1;
    }
    return false;
  } catch {
    return false;
  }
}

/** A Bitcoin wallet as the user may paste it: an address or a supported extended public key. */
export function isValidBitcoinWallet(text: string): boolean {
  if (!isExtendedKey(text)) return isValidBitcoinAddress(text);
  try {
    accountKeys(text);
    return true;
  } catch {
    return false;
  }
}
