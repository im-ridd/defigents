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
  transfer: (amount: bigint): Uint8Array => Uint8Array.from([3, ...u64(amount)]),
  transferChecked: (amount: bigint, decimals: number): Uint8Array => Uint8Array.from([12, ...u64(amount), decimals]),
  createIdempotent: (): Uint8Array => Uint8Array.of(1),
  closeAccount: (): Uint8Array => Uint8Array.of(9),
  computeLimit: (units: number): Uint8Array => Uint8Array.from([2, ...u32(units)]),
  computePrice: (microLamports: bigint): Uint8Array => Uint8Array.from([3, ...u64(microLamports)]),
};

/** The lookup table of the test v0 messages: any address works, the signer never resolves it. */
const TEST_TABLE = 'AddressLookupTab1e1111111111111111111111111';

/**
 * Builds a v0 message the way the worker compiles a swap: payer first, the accounts in `loaded` taken
 * from one lookup table (so the message does not write them out), programs written out.
 */
export function v0Message(
  payer: string,
  instructions: readonly TestInstruction[],
  loaded: readonly string[] = [],
  signers = 1,
): Uint8Array {
  const programs = [...new Set(instructions.map((i) => i.program))];
  const fromTable = [...new Set(loaded)].filter((a) => a !== payer && !programs.includes(a));
  const others = [...new Set(instructions.flatMap((i) => i.accounts))].filter(
    (a) => a !== payer && !programs.includes(a) && !fromTable.includes(a),
  );
  const keys = [payer, ...others, ...programs];
  const index = (key: string): number => {
    const at = keys.indexOf(key);
    return at >= 0 ? at : keys.length + fromTable.indexOf(key);
  };
  const bytes: number[] = [0x80, signers, 0, programs.length, ...compactLength(keys.length)];
  for (const key of keys) bytes.push(...base58.decode(key));
  bytes.push(...new Uint8Array(32).fill(9), ...compactLength(instructions.length));
  for (const instruction of instructions) {
    bytes.push(index(instruction.program), ...compactLength(instruction.accounts.length));
    bytes.push(...instruction.accounts.map(index), ...compactLength(instruction.data.length), ...instruction.data);
  }
  const tables = fromTable.length === 0 ? [] : [TEST_TABLE];
  bytes.push(...compactLength(tables.length));
  for (const table of tables) {
    bytes.push(...base58.decode(table), ...compactLength(fromTable.length), ...fromTable.map((_, i) => i));
    bytes.push(...compactLength(0));
  }
  return Uint8Array.from(bytes);
}

/** The accounts of `shared_accounts_route_v2`, in Jupiter's order; the ones the signer does not read are public ones. */
export const jupiterRouteAccounts = (route: {
  wallet: string;
  source: string;
  destination: string;
  sellMint: string;
  buyMint: string;
  tokenProgram: string;
  jupiter: string;
}): string[] => [
  'CapuXNQoDviLvU1PxFiizLgPNQCxrsag1uMeyk6zLVps',
  route.wallet,
  route.source,
  'Gjmjory7TWKJXD2Jc6hKzAG991wWutFhtbXudzJqgx3p',
  '91bUbswo6Di8235jAPwim1At4cPZLbG2pkpneyqKg4NQ',
  route.destination,
  route.sellMint,
  route.buyMint,
  route.tokenProgram,
  route.tokenProgram,
  'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf',
  route.jupiter,
];

/** Jupiter's exact-input routes, with no route plan: the signer reads only the fixed fields. */
export function jupiterRouteData(
  shared: boolean,
  fields: { inAmount: bigint; quoted: bigint; slippage: number; platformFee?: number; positive?: number },
): Uint8Array {
  const head = shared ? [...Buffer.from('d19853937cfed8e9', 'hex'), 3] : [...Buffer.from('bb64facc31c4af14', 'hex')];
  const u16 = (value: number): number[] => [value & 0xff, value >> 8];
  return Uint8Array.from([
    ...head,
    ...u64(fields.inAmount),
    ...u64(fields.quoted),
    ...u16(fields.slippage),
    ...u16(fields.platformFee ?? 0),
    ...u16(fields.positive ?? 0),
    ...u32(0),
  ]);
}
