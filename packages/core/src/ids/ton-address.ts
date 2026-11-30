/**
 * TON addresses come in several forms for the same account:
 * - raw: `<workchain>:<64 hex>` (e.g. `0:83df…31a8`);
 * - user-friendly: 48 characters of base64 or base64url, bounceable (`EQ…`) or not (`UQ…`),
 *   with a CRC16 checksum.
 * They are all normalised to `<workchain>.<64 lowercase hex>` (ADR 0011): the dot replaces the colon
 * because CAIP-10 does not allow `:` or `_` inside an address.
 */
import { InvalidIdentifierError } from '../errors.ts';

const RAW = /^(-?\d{1,3})[:.]([0-9a-fA-F]{64})$/;
const FRIENDLY = /^[A-Za-z0-9+/_-]{48}$/;
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64(text: string): number[] | undefined {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text.replaceAll('-', '+').replaceAll('_', '/')) {
    const value = BASE64.indexOf(char);
    if (value < 0) return undefined;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}

/** CRC-16/XMODEM, the checksum of user-friendly TON addresses. */
function crc16(bytes: readonly number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function fromFriendly(text: string): string | undefined {
  const bytes = decodeBase64(text);
  if (bytes?.length !== 36) return undefined;
  const checksum = ((bytes[34] ?? 0) << 8) | (bytes[35] ?? 0);
  if (crc16(bytes.slice(0, 34)) !== checksum) return undefined;
  const raw = bytes[1] ?? 0;
  const workchain = raw > 127 ? raw - 256 : raw;
  const hash = bytes
    .slice(2, 34)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${workchain}.${hash}`;
}

/** Normalised TON address (`<workchain>.<hex>`), or undefined when the text is not a valid address. */
export function normalizeTonAddress(text: string): string | undefined {
  const raw = RAW.exec(text);
  if (raw) return `${Number.parseInt(raw[1] ?? '0', 10)}.${(raw[2] ?? '').toLowerCase()}`;
  return FRIENDLY.test(text) ? fromFriendly(text) : undefined;
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeBase64Url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    for (let j = 18; j >= 0; j -= 6) out += BASE64URL[(chunk >> j) & 63] ?? '';
  }
  return out;
}

/**
 * User-friendly form (base64url, bounceable `EQ…` by default) of a normalised `<workchain>.<hex>`
 * address: some services (CoinGecko) only accept this form. 36 bytes encode to exactly 48 characters.
 */
export function tonFriendlyAddress(normalized: string, bounceable = true): string {
  const parsed = RAW.exec(normalized);
  if (!parsed) throw new InvalidIdentifierError(`indirizzo TON non valido: "${normalized}"`);
  const workchain = Number.parseInt(parsed[1] ?? '0', 10);
  const hash = (parsed[2] ?? '').match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? [];
  const body = [bounceable ? 0x11 : 0x51, workchain & 0xff, ...hash];
  const checksum = crc16(body);
  return encodeBase64Url([...body, checksum >> 8, checksum & 0xff]);
}
