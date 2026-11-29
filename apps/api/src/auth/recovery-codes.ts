import { randomBytes } from 'node:crypto';
import { sha256Hex } from './crypto.ts';

/**
 * Recovery codes: 16 Crockford base32 characters (80 bits), shown as XXXX-XXXX-XXXX-XXXX.
 * Unambiguous alphabet (no I, L, O, U); input is normalised so that O/0 and I/1 typos still work.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 16;
const VALID = /^[0-9A-HJKMNP-TV-Z]{16}$/;
export const RECOVERY_CODE_COUNT = 10;

function generateOne(): string {
  // 32 symbols divide 256 exactly: `byte & 31` is uniform, no modulo bias.
  const chars = [...randomBytes(LENGTH)].map((byte) => ALPHABET.charAt(byte & 31)).join('');
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4)).join('-');
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, generateOne);
}

/** Canonical form of user input, or undefined if it cannot be a recovery code. */
export function normalizeRecoveryCode(input: string): string | undefined {
  const canonical = input.toUpperCase().replaceAll(/[\s-]/g, '').replaceAll('O', '0').replaceAll(/[IL]/g, '1');
  return VALID.test(canonical) ? canonical : undefined;
}

/** Hash stored in the database; `code` must already be normalised. */
export function hashRecoveryCode(canonical: string): string {
  return sha256Hex(`recovery:${canonical}`);
}

/** Codes to show once to the user, and the hashes to store. */
export interface RecoveryCodeSet {
  codes: string[];
  hashes: string[];
}

export function newRecoveryCodeSet(count = RECOVERY_CODE_COUNT): RecoveryCodeSet {
  const codes = generateRecoveryCodes(count);
  return { codes, hashes: codes.map((code) => hashRecoveryCode(code.replaceAll('-', ''))) };
}
