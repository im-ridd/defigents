import { sha256 } from '@noble/hashes/sha2';
import { createBase58check } from '@scure/base';

const base58check = createBase58check(sha256);
/** Tron mainnet addresses: 21 bytes, the first one 0x41, base58check-encoded ("T…"). */
const TRON_PREFIX = 0x41;

/** True when `text` is a Tron address with a valid checksum. */
export function isValidTronAddress(text: string): boolean {
  try {
    const payload = base58check.decode(text);
    return payload.length === 21 && payload[0] === TRON_PREFIX;
  } catch {
    return false;
  }
}
