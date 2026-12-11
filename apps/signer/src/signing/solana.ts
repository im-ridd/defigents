import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import { TransactionRefusedError } from '../errors.ts';

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const SPL_CLASSIC_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SPL_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

const TOKEN_PROGRAMS = new Set([SPL_CLASSIC_PROGRAM, SPL_2022_PROGRAM]);
/** System program `Transfer`, token program `TransferChecked`, compute budget limit and price. */
const SYSTEM_TRANSFER = 2;
const TRANSFER_CHECKED = 12;
const SET_COMPUTE_UNIT_LIMIT = 2;
const SET_COMPUTE_UNIT_PRICE = 3;
/** A transfer needs far less; more would only let a bad request burn the wallet's SOL in fees. */
export const MAX_COMPUTE_UNITS = 400_000n;
export const MAX_PRIORITY_FEE_LAMPORTS = 5_000_000n;

/** What a Solana message does, once it is known to be one plain transfer. */
export type SolanaTransfer =
  | { kind: 'sol'; recipient: string; amount: bigint }
  | {
      kind: 'token';
      /** The token account that receives: the associated account of the recipient, checked by the caller. */
      account: string;
      mint: string;
      program: string;
      amount: bigint;
      decimals: number;
      /** The associated account created in the same message for the recipient, if any. */
      created: { owner: string; account: string } | undefined;
    };

interface Instruction {
  program: string;
  accounts: string[];
  data: Uint8Array;
}

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

class Reader {
  #at = 0;
  readonly #bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  byte(): number {
    const value = this.#bytes[this.#at] ?? refuse('the message is cut short');
    this.#at += 1;
    return value;
  }

  /** Solana's compact length: 7 bits per byte, at most three bytes. */
  length(): number {
    let value = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const byte = this.byte();
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value;
    }
    return refuse('the message has a malformed length');
  }

  take(count: number): Uint8Array {
    if (this.#at + count > this.#bytes.length) refuse('the message is cut short');
    const slice = this.#bytes.slice(this.#at, this.#at + count);
    this.#at += count;
    return slice;
  }

  done(): boolean {
    return this.#at === this.#bytes.length;
  }
}

function u64(data: Uint8Array, at: number): bigint {
  return Buffer.from(data).readBigUInt64LE(at);
}

/** Legacy messages only: the API builds them, and they name every account they touch. */
function readMessage(message: Uint8Array): { signers: number; keys: string[]; instructions: Instruction[] } {
  const reader = new Reader(message);
  const signers = reader.byte();
  if ((signers & 0x80) !== 0) refuse('only legacy Solana messages can be signed');
  reader.take(2);
  const keys = Array.from({ length: reader.length() }, () => base58.encode(reader.take(32)));
  reader.take(32); // recent blockhash
  const key = (index: number): string => keys[index] ?? refuse('the message names an unknown account');
  const instructions = Array.from({ length: reader.length() }, () => {
    const program = key(reader.byte());
    const accounts = Array.from(reader.take(reader.length()), key);
    return { program, accounts, data: reader.take(reader.length()) };
  });
  if (!reader.done()) refuse('the message has trailing bytes');
  return { signers, keys, instructions };
}

function onCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Solana's `findProgramAddress`: the first bump, from 255, whose hash is off the curve. */
export function programAddress(seeds: readonly Uint8Array[], program: string): string {
  const programBytes = base58.decode(program);
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash('sha256');
    for (const seed of seeds) hash.update(seed);
    hash.update(Uint8Array.of(bump)).update(programBytes).update('ProgramDerivedAddress');
    const candidate = new Uint8Array(hash.digest());
    if (!onCurve(candidate)) return base58.encode(candidate);
  }
  return refuse('no program address');
}

/** The associated token account of an owner for a mint, under the classic or the 2022 token program. */
export function associatedTokenAccount(owner: string, mint: string, program: string): string {
  return programAddress([base58.decode(owner), base58.decode(program), base58.decode(mint)], ASSOCIATED_TOKEN_PROGRAM);
}

interface Budget {
  limit: bigint | undefined;
  price: bigint;
}

function readBudget(instruction: Instruction, budget: Budget): void {
  const { data } = instruction;
  if (data[0] === SET_COMPUTE_UNIT_LIMIT && data.length === 5) {
    budget.limit = BigInt(Buffer.from(data).readUInt32LE(1));
  } else if (data[0] === SET_COMPUTE_UNIT_PRICE && data.length === 9) {
    budget.price = u64(data, 1);
  } else {
    refuse('only the compute unit limit and price may be set');
  }
}

function checkBudget(budget: Budget): void {
  if (budget.limit !== undefined && budget.limit > MAX_COMPUTE_UNITS) refuse('the compute unit limit is too high');
  if (budget.price === 0n) return;
  if (budget.limit === undefined) refuse('a priority fee needs a compute unit limit');
  const fee = (budget.price * (budget.limit ?? 0n)) / 1_000_000n;
  if (fee > MAX_PRIORITY_FEE_LAMPORTS) refuse('the priority fee is too high');
}

function systemTransfer(instruction: Instruction, payer: string): SolanaTransfer {
  const { data, accounts } = instruction;
  if (data.length !== 12 || Buffer.from(data).readUInt32LE(0) !== SYSTEM_TRANSFER) {
    refuse('only a SOL transfer may use the system program');
  }
  const [from, to] = accounts;
  if (accounts.length !== 2 || from !== payer || to === undefined) refuse('the SOL transfer is not from this wallet');
  const amount = u64(data, 4);
  if (amount === 0n) refuse('the transfer moves nothing');
  return { kind: 'sol', recipient: to ?? '', amount };
}

function tokenTransfer(instruction: Instruction, payer: string): SolanaTransfer {
  const { data, accounts, program } = instruction;
  if (data.length !== 10 || data[0] !== TRANSFER_CHECKED) refuse('only TransferChecked may use the token program');
  const [, mint, account, authority] = accounts;
  if (accounts.length !== 4 || authority !== payer || mint === undefined || account === undefined) {
    refuse('the token transfer is not signed by this wallet');
  }
  const amount = u64(data, 1);
  if (amount === 0n) refuse('the transfer moves nothing');
  return {
    kind: 'token',
    account: account ?? '',
    mint: mint ?? '',
    program,
    amount,
    decimals: data[9] ?? 0,
    created: undefined,
  };
}

/** `Create` or `CreateIdempotent` of an associated token account, paid by this wallet. */
function createAccount(instruction: Instruction, payer: string): { owner: string; account: string; mint: string } {
  const { data, accounts } = instruction;
  if (data.length > 1 || (data.length === 1 && data[0] !== 1))
    refuse('only the creation of a token account is allowed');
  const [funder, account, owner, mint, system, program] = accounts;
  if (accounts.length !== 6 || funder !== payer || system !== SYSTEM_PROGRAM || !TOKEN_PROGRAMS.has(program ?? '')) {
    refuse('the token account creation is not paid by this wallet');
  }
  const expected = associatedTokenAccount(owner ?? '', mint ?? '', program ?? '');
  if (account !== expected) refuse('the token account created is not the associated one');
  return { owner: owner ?? '', account: expected, mint: mint ?? '' };
}

/**
 * Reads a legacy Solana message signed only by `payer` (this wallet), and keeps it only if it is
 * one plain transfer: SOL, or a token with `TransferChecked` (optionally creating the recipient's
 * associated account first), plus a bounded compute budget.
 */
export function parseSolanaMessage(message: Uint8Array, payer: string): SolanaTransfer {
  const { signers, keys, instructions } = readMessage(message);
  if (signers !== 1 || keys[0] !== payer) refuse('the message must be paid and signed by this wallet alone');
  const budget: Budget = { limit: undefined, price: 0n };
  const transfers: SolanaTransfer[] = [];
  const created: { owner: string; account: string; mint: string }[] = [];
  for (const instruction of instructions) {
    if (instruction.program === COMPUTE_BUDGET_PROGRAM) readBudget(instruction, budget);
    else if (instruction.program === SYSTEM_PROGRAM) transfers.push(systemTransfer(instruction, payer));
    else if (TOKEN_PROGRAMS.has(instruction.program)) transfers.push(tokenTransfer(instruction, payer));
    else if (instruction.program === ASSOCIATED_TOKEN_PROGRAM) created.push(createAccount(instruction, payer));
    else refuse('the message calls a program a transfer does not need');
  }
  checkBudget(budget);
  return withCreatedAccount(onlyTransfer(transfers), created);
}

function onlyTransfer(transfers: readonly SolanaTransfer[]): SolanaTransfer {
  const [transfer] = transfers;
  if (transfers.length !== 1 || transfer === undefined) {
    throw new TransactionRefusedError('the message must hold exactly one transfer');
  }
  return transfer;
}

/** A created associated account must be the one the token transfer pays, for the same mint. */
function withCreatedAccount(
  transfer: SolanaTransfer,
  created: readonly { owner: string; account: string; mint: string }[],
): SolanaTransfer {
  const [account] = created;
  if (account === undefined) return transfer;
  if (
    created.length > 1 ||
    transfer.kind !== 'token' ||
    account.account !== transfer.account ||
    account.mint !== transfer.mint
  ) {
    throw new TransactionRefusedError('a token account may be created only for the recipient of the transfer');
  }
  return { ...transfer, created: { owner: account.owner, account: account.account } };
}

/** Signs the message: the wire transaction (one signature, then the message) and its signature in base58. */
export function signSolanaMessage(message: Uint8Array, seed: Uint8Array): { signed: Uint8Array; hash: string } {
  const signature = ed25519.sign(message, seed);
  const signed = new Uint8Array(1 + signature.length + message.length);
  signed[0] = 1;
  signed.set(signature, 1);
  signed.set(message, 1 + signature.length);
  return { signed, hash: base58.encode(signature) };
}
