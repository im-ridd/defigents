import { sha256 } from '@noble/hashes/sha2';
import { bech32, createBase58check } from '@scure/base';

/**
 * Addresses of the networks made after Bitcoin that the app only swaps (docs/piani/fase-swap-4.md): nothing is read
 * there, so checking an address is all it needs to know about them.
 */

const base58check = createBase58check(sha256);
const HASH_BYTES = 20;

/** The bytes in front of the hash of an address with a good checksum; undefined for anything else. */
function versionOf(text: string): number | undefined {
  try {
    const payload = base58check.decode(text);
    return payload.slice(0, -HASH_BYTES).reduce((version, byte) => version * 256 + byte, 0);
  } catch {
    return undefined;
  }
}

/** `X…`, or `7…` for a script. */
const DASH_VERSIONS: ReadonlySet<number | undefined> = new Set([0x4c, 0x10]);
export const isValidDashAddress = (text: string): boolean => text.length === 34 && DASH_VERSIONS.has(versionOf(text));

/** Only the transparent ones, `t1…` and `t3…`: the swap services do not deliver to the shielded ones. */
const ZCASH_VERSIONS: ReadonlySet<number | undefined> = new Set([0x1cb8, 0x1cbd]);
export const isValidZcashAddress = (text: string): boolean => text.length === 35 && ZCASH_VERSIONS.has(versionOf(text));

const CASH_PREFIX = 'bitcoincash';
const CASH_LETTERS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const CASH_CHECKSUM = 8;
/** To a key, `q…`, or to a script, `p…`; both with a hash of 20 bytes. */
const CASH_VERSIONS: ReadonlySet<number | undefined> = new Set([0, 8]);
const CASH_GENERATORS = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];

/** The checksum of cashaddr: 1 for a good address, prefix included. */
function cashChecksum(values: readonly number[]): bigint {
  let checksum = 1n;
  for (const value of values) {
    const top = checksum >> 35n;
    checksum = ((checksum & 0x07ffffffffn) << 5n) ^ BigInt(value);
    for (const [bit, generator] of CASH_GENERATORS.entries()) {
      if (((top >> BigInt(bit)) & 1n) === 1n) checksum ^= generator;
    }
  }
  return checksum;
}

/**
 * A Bitcoin Cash address in its own form, with or without `bitcoincash:`. The old form is refused: it is written
 * exactly as a Bitcoin address, so nobody could tell a coin sent to the wrong network.
 */
export function isValidBitcoinCashAddress(text: string): boolean {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return false;
  const address = text.toLowerCase();
  const body = address.startsWith(`${CASH_PREFIX}:`) ? address.slice(CASH_PREFIX.length + 1) : address;
  const words = Array.from(body, (letter) => CASH_LETTERS.indexOf(letter));
  if (words.includes(-1) || words.length <= CASH_CHECKSUM) return false;
  const prefix = Array.from(CASH_PREFIX, (letter) => (letter.codePointAt(0) ?? 0) & 31);
  if (cashChecksum([...prefix, 0, ...words]) !== 1n) return false;
  try {
    const payload = bech32.fromWords(words.slice(0, -CASH_CHECKSUM));
    return payload.length === HASH_BYTES + 1 && CASH_VERSIONS.has(payload[0]);
  } catch {
    return false;
  }
}
