import { describe, expect, it } from 'vitest';
import { TransactionRefusedError } from '../errors.ts';
import { integerBytes, rlpDecode, rlpEncode, rlpInteger } from './rlp.ts';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const bytes = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'hex'));
const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('RLP', () => {
  it('encodes the vectors of the Ethereum documentation', () => {
    expect(hex(rlpEncode(ascii('dog')))).toBe('83646f67');
    expect(hex(rlpEncode([ascii('cat'), ascii('dog')]))).toBe('c88363617483646f67');
    expect(hex(rlpEncode(new Uint8Array(0)))).toBe('80');
    expect(hex(rlpEncode([]))).toBe('c0');
    expect(hex(rlpEncode(integerBytes(0n)))).toBe('80');
    expect(hex(rlpEncode(integerBytes(15n)))).toBe('0f');
    expect(hex(rlpEncode(integerBytes(1024n)))).toBe('820400');
    expect(hex(rlpEncode([[], [[]], [[], [[]]]]))).toBe('c7c0c1c0c3c0c1c0');
    const long = ascii('Lorem ipsum dolor sit amet, consectetur adipisicing elit');
    expect(hex(rlpEncode(long)).slice(0, 4)).toBe('b838');
  });

  it('decodes what it encodes', () => {
    const item = [
      ascii('cat'),
      [ascii('dog'), new Uint8Array(0)],
      integerBytes(123_456_789n),
      new Uint8Array(70).fill(7),
    ];
    expect(rlpDecode(rlpEncode(item))).toEqual(item);
  });

  it('refuses non-canonical and truncated input', () => {
    for (const bad of ['8105', '83646f', 'c88363617483646f', '83646f6700', 'b80141', '']) {
      expect(() => rlpDecode(bytes(bad)), bad).toThrow(TransactionRefusedError);
    }
  });

  it('reads integers without leading zeros only', () => {
    expect(rlpInteger(bytes('0400'))).toBe(1024n);
    expect(rlpInteger(new Uint8Array(0))).toBe(0n);
    expect(() => rlpInteger(bytes('0004'))).toThrow(TransactionRefusedError);
    expect(() => rlpInteger([])).toThrow(TransactionRefusedError);
  });
});
