/** Little-endian integers and bytes, the way Arch's messages and transactions write them (Borsh). */

export const fromHex = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'hex'));
export const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);
export const join = (...parts: readonly Uint8Array[]): Uint8Array => Uint8Array.from(Buffer.concat(parts));

/** Two's complement when negative; a value that does not fit is a bug, never cut. */
function integer(value: bigint, size: number): Uint8Array {
  const bits = BigInt(size * 8);
  if (value >= 1n << bits || value < -(1n << (bits - 1n))) throw new RangeError('the number does not fit');
  const out = new Uint8Array(size);
  let rest = BigInt.asUintN(size * 8, value);
  for (let i = 0; i < size; i++) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

export const u8 = (value: number): Uint8Array => integer(BigInt(value), 1);
export const u16 = (value: number): Uint8Array => integer(BigInt(value), 2);
export const u32 = (value: number): Uint8Array => integer(BigInt(value), 4);
export const u64 = (value: number | bigint): Uint8Array => integer(BigInt(value), 8);
export const flag = (value: boolean): Uint8Array => Uint8Array.of(value ? 1 : 0);
