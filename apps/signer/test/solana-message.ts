import { base58 } from '@scure/base';

/** Builds legacy Solana messages for the tests, the way the API will: payer first, programs last. */
export interface TestInstruction {
  program: string;
  accounts: string[];
  data: Uint8Array;
}

function compactLength(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    let byte = rest & 0x7f;
    rest >>= 7;
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return out;
}

export function legacyMessage(payer: string, instructions: readonly TestInstruction[], signers = 1): Uint8Array {
  const programs = [...new Set(instructions.map((i) => i.program))];
  const others = [...new Set(instructions.flatMap((i) => i.accounts))].filter(
    (a) => a !== payer && !programs.includes(a),
  );
  const keys = [payer, ...others, ...programs];
  const index = (key: string): number => keys.indexOf(key);
  const bytes: number[] = [signers, 0, programs.length, ...compactLength(keys.length)];
  for (const key of keys) bytes.push(...base58.decode(key));
  bytes.push(...new Uint8Array(32).fill(9), ...compactLength(instructions.length));
  for (const instruction of instructions) {
    bytes.push(index(instruction.program), ...compactLength(instruction.accounts.length));
    bytes.push(...instruction.accounts.map(index), ...compactLength(instruction.data.length), ...instruction.data);
  }
  return Uint8Array.from(bytes);
}

const u32 = (value: number): number[] => [...Buffer.from(Uint32Array.of(value).buffer)];
const u64 = (value: bigint): number[] => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(value);
  return [...buffer];
};

export const data = {
  systemTransfer: (lamports: bigint): Uint8Array => Uint8Array.from([...u32(2), ...u64(lamports)]),
  transferChecked: (amount: bigint, decimals: number): Uint8Array => Uint8Array.from([12, ...u64(amount), decimals]),
  createIdempotent: (): Uint8Array => Uint8Array.of(1),
  computeLimit: (units: number): Uint8Array => Uint8Array.from([2, ...u32(units)]),
  computePrice: (microLamports: bigint): Uint8Array => Uint8Array.from([3, ...u64(microLamports)]),
};
