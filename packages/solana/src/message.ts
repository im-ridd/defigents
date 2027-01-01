import { base58 } from '@scure/base';
import { TOKEN_PROGRAMS } from './chain.ts';
import { programAddress } from './program.ts';

/**
 * Legacy Solana messages for plain transfers (Agents 2): the instructions the signer accepts and the
 * compiler that lays them out. Only the fee payer signs.
 */

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

export interface AccountMeta {
  readonly address: string;
  readonly signer: boolean;
  readonly writable: boolean;
}

export interface Instruction {
  readonly program: string;
  readonly accounts: readonly AccountMeta[];
  readonly data: Uint8Array;
}

const meta = (address: string, writable: boolean, signer = false): AccountMeta => ({ address, signer, writable });

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

const concat = (...parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

/** The account holding `owner`'s tokens of `mint` by convention (Associated Token Account). */
export function associatedTokenAccount(owner: string, mint: string, program: string): string {
  return programAddress([base58.decode(owner), base58.decode(program), base58.decode(mint)], ASSOCIATED_TOKEN_PROGRAM);
}

export function isTokenProgram(program: string): boolean {
  return (TOKEN_PROGRAMS as readonly string[]).includes(program);
}

export const instructions = {
  computeLimit: (units: number): Instruction => ({
    program: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data: concat(Uint8Array.of(2), u32(units)),
  }),
  /** Price of a compute unit in micro-lamports. */
  computePrice: (microLamports: bigint): Instruction => ({
    program: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data: concat(Uint8Array.of(3), u64(microLamports)),
  }),
  systemTransfer: (from: string, to: string, lamports: bigint): Instruction => ({
    program: SYSTEM_PROGRAM,
    accounts: [meta(from, true, true), meta(to, true)],
    data: concat(u32(2), u64(lamports)),
  }),
  transferChecked: (
    token: { program: string; mint: string; decimals: number },
    source: string,
    destination: string,
    owner: string,
    amount: bigint,
  ): Instruction => ({
    program: token.program,
    accounts: [meta(source, true), meta(token.mint, false), meta(destination, true), meta(owner, false, true)],
    data: concat(Uint8Array.of(12), u64(amount), Uint8Array.of(token.decimals)),
  }),
  /** Closes an empty token account of `owner`: its rent goes back to them. */
  closeAccount: (program: string, account: string, owner: string): Instruction => ({
    program,
    accounts: [meta(account, true), meta(owner, true), meta(owner, false, true)],
    data: Uint8Array.of(9),
  }),
  /** Opens `owner`'s token account for `mint` if missing, paid by `payer`; does nothing if it exists. */
  createAccountIdempotent: (
    token: { program: string; mint: string },
    payer: string,
    account: string,
    owner: string,
  ): Instruction => ({
    program: ASSOCIATED_TOKEN_PROGRAM,
    accounts: [
      meta(payer, true, true),
      meta(account, true),
      meta(owner, false),
      meta(token.mint, false),
      meta(SYSTEM_PROGRAM, false),
      meta(token.program, false),
    ],
    data: Uint8Array.of(1),
  }),
};

/** Solana's compact-u16 length prefix. */
function compactLength(length: number): Uint8Array {
  const bytes: number[] = [];
  let rest = length;
  do {
    let byte = rest & 0x7f;
    rest >>= 7;
    if (rest > 0) byte |= 0x80;
    bytes.push(byte);
  } while (rest > 0);
  return Uint8Array.from(bytes);
}

/** Rank of an account in the message: signers first, writable before read-only in each half. */
const rank = (m: AccountMeta): number => (m.signer ? 0 : 2) + (m.writable ? 0 : 1);

function accountList(payer: string, list: readonly Instruction[]): AccountMeta[] {
  const merged = new Map<string, AccountMeta>([[payer, meta(payer, true, true)]]);
  const add = (m: AccountMeta): void => {
    const known = merged.get(m.address);
    merged.set(m.address, known ? meta(m.address, known.writable || m.writable, known.signer || m.signer) : m);
  };
  for (const instruction of list) {
    for (const account of instruction.accounts) add(account);
    add(meta(instruction.program, false));
  }
  // A stable sort keeps the payer first and the order of first use inside each group.
  return [...merged.values()].sort((a, b) => rank(a) - rank(b));
}

/** Lays out a legacy message: header, account keys, recent blockhash, compiled instructions. */
export function compileLegacyMessage(payer: string, list: readonly Instruction[], blockhash: string): Uint8Array {
  const accounts = accountList(payer, list);
  const index = new Map(accounts.map((m, i) => [m.address, i]));
  const at = (address: string): number => index.get(address) ?? 0;
  const header = Uint8Array.of(
    accounts.filter((m) => m.signer).length,
    accounts.filter((m) => m.signer && !m.writable).length,
    accounts.filter((m) => !m.signer && !m.writable).length,
  );
  const compiled = list.map((instruction) =>
    concat(
      Uint8Array.of(at(instruction.program)),
      compactLength(instruction.accounts.length),
      Uint8Array.from(instruction.accounts.map((m) => at(m.address))),
      compactLength(instruction.data.length),
      instruction.data,
    ),
  );
  return concat(
    header,
    compactLength(accounts.length),
    ...accounts.map((m) => base58.decode(m.address)),
    base58.decode(blockhash),
    compactLength(compiled.length),
    ...compiled,
  );
}

/** A transaction for simulation: the message behind one empty signature. */
export function unsignedTransaction(message: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(1), new Uint8Array(64), message);
}

/** A lookup table as the chain holds it now. */
export interface LookupTable {
  readonly address: string;
  readonly addresses: readonly string[];
}

/** The most an account index can be, and the most addresses a message may name. */
const MAX_ACCOUNTS = 256;

interface Loaded {
  table: number;
  index: number;
  meta: AccountMeta;
}

/** Where each account of a v0 message comes from: written out, or taken from a lookup table. */
function placeAccounts(
  payer: string,
  list: readonly Instruction[],
  tables: readonly LookupTable[],
  keepStatic: ReadonlySet<string>,
): { statics: AccountMeta[]; loaded: Loaded[] } {
  const programs = new Set(list.map((i) => i.program));
  const statics: AccountMeta[] = [];
  const loaded: Loaded[] = [];
  for (const account of accountList(payer, list)) {
    const fixed = account.signer || programs.has(account.address) || keepStatic.has(account.address);
    const found = fixed ? undefined : findInTables(tables, account.address);
    if (found === undefined) statics.push(account);
    else loaded.push({ ...found, meta: account });
  }
  return { statics, loaded };
}

/** The first table that holds the address at an index a message can name. */
function findInTables(tables: readonly LookupTable[], address: string): { table: number; index: number } | undefined {
  for (const [table, { addresses }] of tables.entries()) {
    const index = addresses.indexOf(address);
    if (index >= 0 && index < MAX_ACCOUNTS) return { table, index };
  }
  return undefined;
}

/**
 * Lays out a v0 message (Agents 3-8): the payer, the signers, the programs and the accounts in
 * `keepStatic` written out; any other account found in a lookup table taken from it, writable ones
 * first. The signer reads the accounts written out, so the wallet's own must be in `keepStatic`.
 */
export function compileV0Message(
  payer: string,
  list: readonly Instruction[],
  tables: readonly LookupTable[],
  keepStatic: ReadonlySet<string>,
  blockhash: string,
): Uint8Array {
  const { statics, loaded } = placeAccounts(payer, list, tables, keepStatic);
  const used = tables.map((table, at) => ({
    table,
    writable: loaded.filter((l) => l.table === at && l.meta.writable),
    readonly: loaded.filter((l) => l.table === at && !l.meta.writable),
  }));
  const order = [
    ...statics.map((m) => m.address),
    ...used.flatMap((u) => u.writable.map((l) => l.meta.address)),
    ...used.flatMap((u) => u.readonly.map((l) => l.meta.address)),
  ];
  if (order.length > MAX_ACCOUNTS) throw new RangeError('the message names too many accounts');
  const index = new Map(order.map((address, i) => [address, i]));
  const at = (address: string): number => index.get(address) ?? 0;
  const header = Uint8Array.of(
    statics.filter((m) => m.signer).length,
    statics.filter((m) => m.signer && !m.writable).length,
    statics.filter((m) => !m.signer && !m.writable).length,
  );
  const compiled = list.map((instruction) =>
    concat(
      Uint8Array.of(at(instruction.program)),
      compactLength(instruction.accounts.length),
      Uint8Array.from(instruction.accounts.map((m) => at(m.address))),
      compactLength(instruction.data.length),
      instruction.data,
    ),
  );
  const lookups = used
    .filter((u) => u.writable.length + u.readonly.length > 0)
    .map((u) =>
      concat(
        base58.decode(u.table.address),
        compactLength(u.writable.length),
        Uint8Array.from(u.writable.map((l) => l.index)),
        compactLength(u.readonly.length),
        Uint8Array.from(u.readonly.map((l) => l.index)),
      ),
    );
  return concat(
    Uint8Array.of(0x80),
    header,
    compactLength(statics.length),
    ...statics.map((m) => base58.decode(m.address)),
    base58.decode(blockhash),
    compactLength(compiled.length),
    ...compiled,
    compactLength(lookups.length),
    ...lookups,
  );
}

/** Size of a lookup table account's header; the addresses follow, 32 bytes each. */
const LOOKUP_TABLE_HEADER = 56;
const NEVER_DEACTIVATED = 0xffff_ffff_ffff_ffffn;

/** The addresses of a lookup table account; undefined when it is not an active table. */
export function readLookupTable(address: string, data: Uint8Array): LookupTable | undefined {
  if (data.length < LOOKUP_TABLE_HEADER || (data.length - LOOKUP_TABLE_HEADER) % 32 !== 0) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== 1 || view.getBigUint64(4, true) !== NEVER_DEACTIVATED) return undefined;
  const addresses: string[] = [];
  for (let offset = LOOKUP_TABLE_HEADER; offset < data.length; offset += 32) {
    addresses.push(base58.encode(data.subarray(offset, offset + 32)));
  }
  return { address, addresses };
}
