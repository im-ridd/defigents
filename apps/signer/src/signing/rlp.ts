import { TransactionRefusedError } from '../errors.ts';

/** An RLP item: a byte string or a list of items (Ethereum's recursive length prefix). */
export type RlpItem = Uint8Array | RlpItem[];

function lengthBytes(length: number): Uint8Array {
  const bytes: number[] = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
  return Uint8Array.from(bytes);
}

function prefixed(shortBase: number, longBase: number, payload: Uint8Array): Uint8Array {
  if (payload.length <= 55) return Uint8Array.from([shortBase + payload.length, ...payload]);
  const size = lengthBytes(payload.length);
  return Uint8Array.from([longBase + size.length, ...size, ...payload]);
}

export function rlpEncode(item: RlpItem): Uint8Array {
  if (item instanceof Uint8Array) {
    const first = item[0];
    if (item.length === 1 && first !== undefined && first < 0x80) return item;
    return prefixed(0x80, 0xb7, item);
  }
  const parts = item.map(rlpEncode);
  const payload = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    payload.set(part, offset);
    offset += part.length;
  }
  return prefixed(0xc0, 0xf7, payload);
}

const refuse = (): never => {
  throw new TransactionRefusedError('the transaction is not valid RLP');
};

function readLength(bytes: Uint8Array, at: number, size: number): number {
  if (size > 4 || at + size > bytes.length || bytes[at] === 0) refuse();
  let length = 0;
  for (let i = 0; i < size; i++) length = length * 256 + (bytes[at + i] ?? 0);
  if (length <= 55) refuse();
  return length;
}

/** One item at `at`: where its payload starts, how long it is, and whether it is a list. */
function header(bytes: Uint8Array, at: number): { start: number; length: number; list: boolean } {
  const first = bytes[at] ?? refuse();
  if (first < 0x80) return { start: at, length: 1, list: false };
  if (first <= 0xb7) {
    const length = first - 0x80;
    // A single byte below 0x80 must be encoded as itself (canonical form).
    if (length === 1 && (bytes[at + 1] ?? 0) < 0x80) refuse();
    return { start: at + 1, length, list: false };
  }
  if (first <= 0xbf) {
    const size = first - 0xb7;
    return { start: at + 1 + size, length: readLength(bytes, at + 1, size), list: false };
  }
  if (first <= 0xf7) return { start: at + 1, length: first - 0xc0, list: true };
  const size = first - 0xf7;
  return { start: at + 1 + size, length: readLength(bytes, at + 1, size), list: true };
}

function decodeAt(bytes: Uint8Array, at: number): { item: RlpItem; end: number } {
  const { start, length, list } = header(bytes, at);
  const end = start + length;
  if (end > bytes.length) refuse();
  if (!list) return { item: bytes.slice(start, end), end };
  const items: RlpItem[] = [];
  for (let next = start; next < end;) {
    const decoded = decodeAt(bytes, next);
    if (decoded.end > end) refuse();
    items.push(decoded.item);
    next = decoded.end;
  }
  return { item: items, end };
}

/** Strict decoding: canonical lengths only, and nothing left over. */
export function rlpDecode(bytes: Uint8Array): RlpItem {
  const { item, end } = decodeAt(bytes, 0);
  if (end !== bytes.length) refuse();
  return item;
}

/** An unsigned integer field: big-endian, no leading zero (zero is the empty string). */
export function rlpInteger(item: RlpItem | undefined): bigint {
  if (!(item instanceof Uint8Array) || item.length > 32 || item[0] === 0) {
    throw new TransactionRefusedError('the transaction has a malformed number');
  }
  return item.length === 0 ? 0n : BigInt(`0x${Buffer.from(item).toString('hex')}`);
}

export function integerBytes(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array(0);
  const hex = value.toString(16);
  return Uint8Array.from(Buffer.from(hex.length % 2 === 0 ? hex : `0${hex}`, 'hex'));
}
