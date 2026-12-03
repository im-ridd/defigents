import { KASPA_PREFIX } from './chain.ts';

/**
 * Kaspa addresses: the `kaspa` prefix, then a payload in the bech32 alphabet with a CashAddr
 * checksum (40 bits, 8 characters). The version character says the kind: `q` a key, `p` a script.
 */
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATORS = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
const PAYLOAD = /^[qp][02-9ac-hj-np-z]{60,70}$/;

function polymod(values: readonly number[]): bigint {
  let c = 1n;
  for (const value of values) {
    const top = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(value);
    GENERATORS.forEach((generator, i) => {
      if ((top >> BigInt(i)) & 1n) c ^= generator;
    });
  }
  return c ^ 1n;
}

/** The payload of an address as stored (lower case, without `kaspa:`), or undefined. */
export function kaspaPayload(text: string): string | undefined {
  const lower = text.trim().toLowerCase();
  const payload = lower.startsWith(`${KASPA_PREFIX}:`) ? lower.slice(KASPA_PREFIX.length + 1) : lower;
  return PAYLOAD.test(payload) ? payload : undefined;
}

/** True when `text` (with or without `kaspa:`) is a mainnet address with a valid checksum. */
export function isValidKaspaAddress(text: string): boolean {
  const payload = kaspaPayload(text);
  if (payload === undefined) return false;
  // ASCII only (checked above): one code unit per character.
  const prefix = Array.from({ length: KASPA_PREFIX.length }, (_, i) => KASPA_PREFIX.charCodeAt(i) & 31);
  const data = Array.from({ length: payload.length }, (_, i) => CHARSET.indexOf(payload.charAt(i)));
  return polymod([...prefix, 0, ...data]) === 0n;
}

/** The address as the API wants it. */
export function apiAddress(payload: string): string {
  return `${KASPA_PREFIX}:${payload}`;
}
