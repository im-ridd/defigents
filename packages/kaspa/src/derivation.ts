import { DomainError } from '@defigents/core';
import { HDKey } from '@scure/bip32';
import { schnorrPayload } from './address.ts';

/**
 * Kaspa extended public keys (ADR 0025): the account key `m/44'/111111'/<account>'` that wallets
 * export (Kaspa NG: `kpub…`; some show it with the Bitcoin `xpub` prefix). Receive addresses are
 * the children of branch 0, change addresses of branch 1. The key never leaves the app: only the
 * derived addresses are sent to the API. Checked against rusty-kaspa's own test vectors.
 */
export class InvalidKaspaKeyError extends DomainError {
  readonly code = 'INVALID_EXTENDED_KEY';
}

/** Version bytes of the public keys: `kpub` (Kaspa mainnet) and `xpub` (Bitcoin's, used by some wallets). */
const VERSIONS: Readonly<Record<string, number>> = { kpub: 0x038f332e, xpub: 0x0488b21e };
const EXTENDED = /^[kx]pub[1-9A-HJ-NP-Za-km-z]{107}$/;

export interface KaspaAccountKey {
  /** Payload (without `kaspa:`) of the address at `branch/index` (0 receive, 1 change). */
  address(branch: 0 | 1, index: number): string;
}

export function isKaspaExtendedKey(text: string): boolean {
  return EXTENDED.test(text);
}

export function kaspaAccountKey(text: string): KaspaAccountKey {
  const version = VERSIONS[text.slice(0, 4)];
  if (version === undefined || !EXTENDED.test(text)) throw new InvalidKaspaKeyError('kpub or xpub needed');
  let key: HDKey;
  try {
    key = HDKey.fromExtendedKey(text, { public: version, private: 0 });
  } catch (error) {
    throw new InvalidKaspaKeyError('invalid extended public key', { cause: error });
  }
  const branches = [key.deriveChild(0), key.deriveChild(1)] as const;
  return {
    address: (branch, index) => {
      const publicKey = branches[branch].deriveChild(index).publicKey;
      if (!publicKey) throw new InvalidKaspaKeyError('derivation failed');
      // Compressed key without its parity byte: the x-only key of Schnorr addresses.
      return schnorrPayload(publicKey.slice(1));
    },
  };
}

/** True when `text` is an extended public key Kaspa addresses can be derived from. */
export function isValidKaspaExtendedKey(text: string): boolean {
  try {
    kaspaAccountKey(text);
    return true;
  } catch {
    return false;
  }
}
