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
/** Token program `CloseAccount`: the network refuses it while the account still holds tokens. */
const CLOSE_ACCOUNT = 9;
const SET_COMPUTE_UNIT_LIMIT = 2;
const SET_COMPUTE_UNIT_PRICE = 3;
/** A transfer needs far less; more would only let a bad request burn the wallet's SOL in fees. */
export const MAX_COMPUTE_UNITS = 400_000n;
export const MAX_PRIORITY_FEE_LAMPORTS = 5_000_000n;
const SIGNATURE_FEE_LAMPORTS = 5000n;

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

/** An instruction as read from a message; an account loaded from a lookup table is `undefined`. */
export interface ReadInstruction {
  program: string;
  accounts: (string | undefined)[];
  data: Uint8Array;
}

/** A message as read: its version, its signers and the keys it writes out in full. */
export interface ReadMessage {
  version: 'legacy' | 0;
  signers: number;
  keys: string[];
  instructions: ReadInstruction[];
}

/** Bit of the first byte that marks a versioned message. */
const VERSIONED = 0x80;

/** The accounts a v0 message loads from its lookup tables: the signer cannot know which they are. */
function loadedCount(reader: Reader): number {
  let loaded = 0;
  const tables = reader.length();
  for (let i = 0; i < tables; i++) {
    reader.take(32);
    loaded += reader.take(reader.length()).length;
    loaded += reader.take(reader.length()).length;
  }
  return loaded;
}

/**
 * Reads a legacy or a v0 message. Programs must be written in the message itself; an account taken
 * from a lookup table is left unknown (`undefined`): whoever relies on an account must find it written.
 */
export function readSolanaMessage(message: Uint8Array): ReadMessage {
  const reader = new Reader(message);
  const first = reader.byte();
  const versioned = (first & VERSIONED) !== 0;
  if (versioned && (first & ~VERSIONED) !== 0) refuse('only legacy and v0 Solana messages can be signed');
  const signers = versioned ? reader.byte() : first;
  reader.take(2);
  const keys = Array.from({ length: reader.length() }, () => base58.encode(reader.take(32)));
  reader.take(32); // recent blockhash
  const raw = Array.from({ length: reader.length() }, () => ({
    program: reader.byte(),
    accounts: Array.from(reader.take(reader.length())),
    data: reader.take(reader.length()),
  }));
  const total = keys.length + (versioned ? loadedCount(reader) : 0);
  if (!reader.done()) refuse('the message has trailing bytes');
  const account = (index: number): string | undefined =>
    index < total ? keys[index] : refuse('the message names an unknown account');
  const instructions = raw.map((i) => ({
    program: keys[i.program] ?? refuse('the message calls a program it does not write out'),
    accounts: i.accounts.map(account),
    data: i.data,
  }));
  return { version: versioned ? 0 : 'legacy', signers, keys, instructions };
}

/** Legacy messages only, for transfers: the worker builds them, and they name every account they touch. */
function readMessage(message: Uint8Array): { signers: number; keys: string[]; instructions: Instruction[] } {
  const read = readSolanaMessage(message);
  if (read.version !== 'legacy') refuse('only legacy Solana messages can be signed');
  const instructions = read.instructions.map((i) => ({
    program: i.program,
    accounts: i.accounts.map((a) => a ?? refuse('the message names an unknown account')),
    data: i.data,
  }));
  return { signers: read.signers, keys: read.keys, instructions };
}

function onCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

/** A program derived address, and the bump that makes it: some programs want to be told that too. */
export interface DerivedAddress {
  address: string;
  bump: number;
}

/** Solana's `findProgramAddress`: the first bump, from 255, whose hash is off the curve. */
export function derivedAddress(seeds: readonly Uint8Array[], program: string): DerivedAddress {
  const programBytes = base58.decode(program);
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash('sha256');
    for (const seed of seeds) hash.update(seed);
    hash.update(Uint8Array.of(bump)).update(programBytes).update('ProgramDerivedAddress');
    const candidate = new Uint8Array(hash.digest());
    if (!onCurve(candidate)) return { address: base58.encode(candidate), bump };
  }
  return refuse('no program address');
}

export const programAddress = (seeds: readonly Uint8Array[], program: string): string =>
  derivedAddress(seeds, program).address;

/** The associated token account of an owner for a mint, under the classic or the 2022 token program. */
export function associatedTokenAccount(owner: string, mint: string, program: string): string {
  return programAddress([base58.decode(owner), base58.decode(program), base58.decode(mint)], ASSOCIATED_TOKEN_PROGRAM);
}

/** The compute budget a message sets: unit limit (unset: the runtime's default) and price. */
export interface Budget {
  limit: bigint | undefined;
  price: bigint;
}

export function readBudget(instruction: Pick<Instruction, 'data'>, budget: Budget): void {
  const { data } = instruction;
  if (data[0] === SET_COMPUTE_UNIT_LIMIT && data.length === 5) {
    budget.limit = BigInt(Buffer.from(data).readUInt32LE(1));
  } else if (data[0] === SET_COMPUTE_UNIT_PRICE && data.length === 9) {
    budget.price = u64(data, 1);
  } else {
    refuse('only the compute unit limit and price may be set');
  }
}

/** What a message with one signature costs in lamports, whatever it does. */
export function solanaFeeOf(message: Uint8Array): bigint {
  const budget: Budget = { limit: undefined, price: 0n };
  for (const instruction of readSolanaMessage(message).instructions) {
    if (instruction.program === COMPUTE_BUDGET_PROGRAM) readBudget(instruction, budget);
  }
  return SIGNATURE_FEE_LAMPORTS + (budget.price * (budget.limit ?? 0n)) / 1_000_000n;
}

/** At most `maxUnits`, and a priority fee within the signer's ceiling. */
export function checkBudget(budget: Budget, maxUnits: bigint = MAX_COMPUTE_UNITS): void {
  if (budget.limit !== undefined && budget.limit > maxUnits) refuse('the compute unit limit is too high');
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

/** `CloseAccount` of a token account of this wallet, whose rent comes back to this same wallet. Returns the account. */
function closeAccount({ data, accounts }: Instruction, payer: string): string {
  const [account, destination, owner] = accounts;
  if (data.length !== 1 || accounts.length !== 3 || owner !== payer || destination !== payer) {
    refuse('a token account may be closed only towards this wallet');
  }
  return account ?? '';
}

/** What a legacy message does, instruction by instruction, each already known to be of an allowed kind. */
interface MessageParts {
  transfers: SolanaTransfer[];
  created: { owner: string; account: string; mint: string }[];
  /** Token accounts of this wallet that are closed. */
  closed: string[];
}

/** Reads a legacy message signed only by `payer` (this wallet), with a bounded compute budget. */
function partsOf(message: Uint8Array, payer: string): MessageParts {
  const { signers, keys, instructions } = readMessage(message);
  if (signers !== 1 || keys[0] !== payer) refuse('the message must be paid and signed by this wallet alone');
  const budget: Budget = { limit: undefined, price: 0n };
  const parts: MessageParts = { transfers: [], created: [], closed: [] };
  for (const instruction of instructions) {
    if (instruction.program === COMPUTE_BUDGET_PROGRAM) readBudget(instruction, budget);
    else if (instruction.program === SYSTEM_PROGRAM) parts.transfers.push(systemTransfer(instruction, payer));
    else if (TOKEN_PROGRAMS.has(instruction.program)) tokenInstruction(instruction, payer, parts);
    else if (instruction.program === ASSOCIATED_TOKEN_PROGRAM) parts.created.push(createAccount(instruction, payer));
    else refuse('the message calls a program a transfer does not need');
  }
  checkBudget(budget);
  return parts;
}

function tokenInstruction(instruction: Instruction, payer: string, parts: MessageParts): void {
  if (instruction.data[0] === CLOSE_ACCOUNT) parts.closed.push(closeAccount(instruction, payer));
  else parts.transfers.push(tokenTransfer(instruction, payer));
}

/**
 * Keeps a message only if it is one plain transfer: SOL, or a token with `TransferChecked` (optionally creating
 * the recipient's associated account first).
 */
export function parseSolanaMessage(message: Uint8Array, payer: string): SolanaTransfer {
  const { transfers, created, closed } = partsOf(message, payer);
  if (closed.length > 0) refuse('a transfer closes no token account');
  return withCreatedAccount(onlyTransfer(transfers), created);
}

/** Keeps a message only if it is one SOL transfer, with the token accounts of this wallet that it closes before. */
export function parseSolanaEmptying(
  message: Uint8Array,
  payer: string,
): { recipient: string; amount: bigint; closed: number } {
  const { transfers, created, closed } = partsOf(message, payer);
  const transfer = onlyTransfer(transfers);
  if (transfer.kind !== 'sol' || created.length > 0) {
    throw new TransactionRefusedError('only SOL leaves with the accounts that are closed');
  }
  return { recipient: transfer.recipient, amount: transfer.amount, closed: new Set(closed).size };
}

/** Keeps a message only if all it does is open one associated token account. */
export function parseSolanaAccountOpening(message: Uint8Array, payer: string): { owner: string; mint: string } {
  const { transfers, created, closed } = partsOf(message, payer);
  const [account] = created;
  if (account === undefined || created.length !== 1 || transfers.length + closed.length > 0) {
    throw new TransactionRefusedError('the message must only open one token account');
  }
  return { owner: account.owner, mint: account.mint };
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
