import { DomainError } from '@defigents/core';
import { ripemd160 } from '@noble/hashes/legacy';
import { sha256 } from '@noble/hashes/sha2';
import { bech32, createBase58check } from '@scure/base';
import { HDKey } from '@scure/bip32';

/**
 * Local derivation of receive and change addresses from an extended public key (BIP32).
 * The key never leaves the app: only the derived addresses are sent to the data provider.
 * Supported: xpub (BIP44, P2PKH), ypub (BIP49, P2SH-P2WPKH), zpub (BIP84, P2WPKH).
 * Taproot (BIP86) also uses the `xpub` prefix, so it cannot be told apart from legacy: it needs an
 * output descriptor, left for later.
 */
export type ScriptType = 'p2pkh' | 'p2sh-p2wpkh' | 'p2wpkh';

export class InvalidExtendedKeyError extends DomainError {
  readonly code = 'INVALID_EXTENDED_KEY';
}

const base58check = createBase58check(sha256);

const VERSIONS: Readonly<Record<string, { public: number; script: ScriptType }>> = {
  xpub: { public: 0x0488b21e, script: 'p2pkh' },
  ypub: { public: 0x049d7cb2, script: 'p2sh-p2wpkh' },
  zpub: { public: 0x04b24746, script: 'p2wpkh' },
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

/** Parses an account-level extended public key (checksum included). */
export function parseExtendedKey(text: string): AccountKey {
  const spec = VERSIONS[text.slice(0, 4)];
  if (!spec) throw new InvalidExtendedKeyError('chiave pubblica estesa non supportata (servono xpub, ypub o zpub)');
  let key: HDKey;
  try {
    key = HDKey.fromExtendedKey(text, { public: spec.public, private: 0 });
  } catch (error) {
    throw new InvalidExtendedKeyError('chiave pubblica estesa non valida', { cause: error });
  }
  const branches = [key.deriveChild(0), key.deriveChild(1)] as const;
  return {
    script: spec.script,
    address: (branch, index) => {
      const publicKey = branches[branch].deriveChild(index).publicKey;
      if (!publicKey) throw new InvalidExtendedKeyError('derivazione non riuscita');
      return addressFor(publicKey, spec.script);
    },
  };
}
