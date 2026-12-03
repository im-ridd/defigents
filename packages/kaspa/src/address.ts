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
  const prefix = prefixValues();
  const data = Array.from({ length: payload.length }, (_, i) => CHARSET.indexOf(payload.charAt(i)));
  return polymod([...prefix, 0, ...data]) === 0n;
}

const prefixValues = (): number[] =>
  Array.from({ length: KASPA_PREFIX.length }, (_, i) => KASPA_PREFIX.charCodeAt(i) & 31);

/**
 * The payload (without `kaspa:`) of the default address of a key (ADR 0025): version 0 (Schnorr)
 * and the 32-byte x-only public key, as Kaspa wallets derive them.
 */
export function schnorrPayload(xOnly: Uint8Array): string {
  const bytes = [0, ...xOnly];
  // 8-bit bytes to 5-bit words, the last one padded.
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const mod = polymod([...prefixValues(), 0, ...words, 0, 0, 0, 0, 0, 0, 0, 0]);
  const checksum = Array.from({ length: 8 }, (_, i) => Number((mod >> BigInt(5 * (7 - i))) & 31n));
  return [...words, ...checksum].map((w) => CHARSET.charAt(w)).join('');
}

/** The address as the API wants it. */
export function apiAddress(payload: string): string {
  return `${KASPA_PREFIX}:${payload}`;
}
