import { TransactionRefusedError } from '../errors.ts';

/**
 * Just enough of the Solidity ABI to read router calls (Agents 3-8): 32-byte words, addresses,
 * integers and the offsets of dynamic values, each bounds-checked. Anything malformed is a refusal:
 * the signer never guesses what a call means.
 */

const WORD = 32;
const MAX_OFFSET = 1 << 20;

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

export class AbiReader {
  readonly #data: Uint8Array;

  /** `data` is the calldata after the four bytes of the selector. */
  constructor(data: Uint8Array) {
    this.#data = data;
  }

  #word(at: number): Uint8Array {
    if (!Number.isSafeInteger(at) || at < 0 || at + WORD > this.#data.length) refuse('the call is cut short');
    return this.#data.subarray(at, at + WORD);
  }

  /** The unsigned integer at byte `at`. */
  uint(at: number): bigint {
    return BigInt(`0x${Buffer.from(this.#word(at)).toString('hex')}`);
  }

  /** The lowercase address at byte `at`; the twelve bytes before it must be zero. */
  address(at: number): string {
    const word = this.#word(at);
    if (word.subarray(0, 12).some((b) => b !== 0)) refuse('the call has a malformed address');
    return `0x${Buffer.from(word.subarray(12)).toString('hex')}`;
  }

  /** Where a dynamic value starts: the offset at byte `at`, counted from `base`. */
  offset(at: number, base: number): number {
    const value = this.uint(at);
    if (value > BigInt(MAX_OFFSET) || value % BigInt(WORD) !== 0n) refuse('the call has a malformed offset');
    const start = base + Number(value);
    this.#word(start);
    return start;
  }

  /** The length word at byte `at` of an array or a `bytes`, bounded by what the call holds. */
  length(at: number): number {
    const value = this.uint(at);
    if (value > BigInt(this.#data.length)) refuse('the call has a malformed length');
    return Number(value);
  }
}

/** The selector (lowercase hex, no prefix) and the ABI-encoded rest of a call. */
export function splitCall(data: Uint8Array): { selector: string; reader: AbiReader } {
  if (data.length < 4) refuse('the transaction calls nothing');
  return { selector: Buffer.from(data.subarray(0, 4)).toString('hex'), reader: new AbiReader(data.subarray(4)) };
}
