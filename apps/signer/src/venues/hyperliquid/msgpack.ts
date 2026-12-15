/**
 * The part of MessagePack that Hyperliquid's actions use: maps with string keys, arrays, strings,
 * non-negative integers, booleans and nil. Integers take their smallest encoding and map keys keep
 * their insertion order, as Python's `msgpack` does: the action hash depends on both.
 */

export type Packable =
  null | boolean | number | bigint | string | readonly Packable[] | { readonly [key: string]: Packable | undefined };

const encoder = new TextEncoder();

function bigEndian(value: bigint, size: number, out: number[]): void {
  for (let i = size - 1; i >= 0; i--) out.push(Number((value >> BigInt(8 * i)) & 0xffn));
}

function packInteger(value: number | bigint, out: number[]): void {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new RangeError('only exact integers are packed');
  const v = BigInt(value);
  if (v < 0n) throw new RangeError('actions use no negative integers');
  if (v < 0x80n) out.push(Number(v));
  else if (v < 0x100n) out.push(0xcc, Number(v));
  else if (v < 0x1_0000n) {
    out.push(0xcd);
    bigEndian(v, 2, out);
  } else if (v < 0x1_0000_0000n) {
    out.push(0xce);
    bigEndian(v, 4, out);
  } else if (v < 1n << 64n) {
    out.push(0xcf);
    bigEndian(v, 8, out);
  } else throw new RangeError('integer too large');
}

function packString(value: string, out: number[]): void {
  const bytes = encoder.encode(value);
  const n = bytes.length;
  if (n < 32) out.push(0xa0 | n);
  else if (n < 0x100) out.push(0xd9, n);
  else if (n < 0x1_0000) out.push(0xda, n >> 8, n & 0xff);
  else throw new RangeError('string too long');
  for (const byte of bytes) out.push(byte);
}

function packLength(n: number, fix: number, sixteen: number, out: number[]): void {
  if (n < 16) out.push(fix | n);
  else if (n < 0x1_0000) out.push(sixteen, n >> 8, n & 0xff);
  else throw new RangeError('collection too long');
}

function packInto(value: Packable, out: number[]): void {
  if (value === null) out.push(0xc0);
  else if (typeof value === 'boolean') out.push(value ? 0xc3 : 0xc2);
  else if (typeof value === 'number' || typeof value === 'bigint') packInteger(value, out);
  else if (typeof value === 'string') packString(value, out);
  else if (Array.isArray(value)) {
    const items = value as readonly Packable[];
    packLength(items.length, 0x90, 0xdc, out);
    for (const item of items) packInto(item, out);
  } else {
    const entries = Object.entries(value).filter((entry): entry is [string, Packable] => entry[1] !== undefined);
    packLength(entries.length, 0x80, 0xde, out);
    for (const [key, item] of entries) {
      packString(key, out);
      packInto(item, out);
    }
  }
}

export function msgpack(value: Packable): Uint8Array {
  const out: number[] = [];
  packInto(value, out);
  return Uint8Array.from(out);
}

export function uint64(value: number | bigint): Uint8Array {
  const out: number[] = [];
  bigEndian(BigInt(value), 8, out);
  return Uint8Array.from(out);
}
