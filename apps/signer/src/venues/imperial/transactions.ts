import { base58 } from '@scure/base';
import { TransactionRefusedError } from '../../errors.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  checkBudget,
  COMPUTE_BUDGET_PROGRAM,
  readBudget,
  readSolanaMessage,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
  type Budget,
  type ReadInstruction,
} from '../../signing/solana.ts';
import { IMPERIAL_PROGRAM, imperialAccounts, MIN_IMPERIAL_DEPOSIT, USDC, type ImperialAccounts } from './network.ts';

/**
 * The transactions a wallet signs for Imperial (ADR 0057), read again from their bytes: USDC in, USDC
 * out to the wallet itself, and the key that may sign in for it. The wallet pays and signs alone, and
 * anything a message does besides is refused.
 */

/** Every instruction a message to Imperial may hold, by what it does. */
export type ImperialStep =
  /** Opens the wallet's account there. */
  | { kind: 'open' }
  /** Makes the USDC account of the wallet's profile, if it is not there. */
  | { kind: 'create' }
  | { kind: 'deposit'; amount: bigint }
  | { kind: 'withdraw'; amount: bigint }
  /** The key that may sign in; null takes it away. */
  | { kind: 'trading-key'; address: string | null };

const OPEN_ACCOUNT = 0x02;
const WITHDRAW = 0x0d;
const SET_TRADING_KEY = 0x22;
const TOKEN_TRANSFER = 0x03;
const CREATE_IDEMPOTENT = 0x01;
const NO_KEY = new Uint8Array(32);

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

function sameAccounts(instruction: ReadInstruction, expected: readonly string[]): boolean {
  const { accounts } = instruction;
  return accounts.length === expected.length && expected.every((account, i) => accounts[i] === account);
}

function ownInstruction(instruction: ReadInstruction, own: ImperialAccounts): ImperialStep {
  const data = Buffer.from(instruction.data);
  const { wallet, user, profile, walletUsdc, profileUsdc } = own;
  if (
    data[0] === OPEN_ACCOUNT &&
    data.length === 9 &&
    sameAccounts(instruction, [user, wallet, wallet, SYSTEM_PROGRAM])
  ) {
    if (data.readBigUInt64LE(1) !== BigInt(own.userBump)) refuse("this does not open the wallet's own account");
    return { kind: 'open' };
  }
  if (data[0] === SET_TRADING_KEY && data.length === 33 && sameAccounts(instruction, [user, wallet])) {
    const key = Uint8Array.from(data.subarray(1));
    return { kind: 'trading-key', address: Buffer.from(key).equals(NO_KEY) ? null : base58.encode(key) };
  }
  const paysWallet = [profile, user, wallet, profileUsdc, walletUsdc, USDC, SPL_CLASSIC_PROGRAM];
  if (data[0] === WITHDRAW && data.length === 17 && sameAccounts(instruction, paysWallet)) {
    if (data.readBigUInt64LE(1) !== 0n) refuse('only the first sub-account is used');
    return { kind: 'withdraw', amount: data.readBigUInt64LE(9) };
  }
  return refuse('this call to Imperial is not a deposit, a withdrawal to this wallet or its trading key');
}

function tokenTransfer(instruction: ReadInstruction, own: ImperialAccounts): ImperialStep {
  const data = Buffer.from(instruction.data);
  const expected = [own.walletUsdc, own.profileUsdc, own.wallet];
  if (data[0] !== TOKEN_TRANSFER || data.length !== 9 || !sameAccounts(instruction, expected)) {
    refuse('a deposit moves USDC from this wallet to its own account on Imperial, nothing else');
  }
  return { kind: 'deposit', amount: data.readBigUInt64LE(1) };
}

function createdAccount(instruction: ReadInstruction, own: ImperialAccounts): ImperialStep {
  const { data } = instruction;
  const expected = [own.wallet, own.profileUsdc, own.profile, USDC, SYSTEM_PROGRAM, SPL_CLASSIC_PROGRAM];
  if (data.length !== 1 || data[0] !== CREATE_IDEMPOTENT || !sameAccounts(instruction, expected)) {
    refuse("only the USDC account of this wallet's own profile may be created");
  }
  return { kind: 'create' };
}

function stepOf(instruction: ReadInstruction, own: ImperialAccounts): ImperialStep {
  switch (instruction.program) {
    case IMPERIAL_PROGRAM:
      return ownInstruction(instruction, own);
    case SPL_CLASSIC_PROGRAM:
      return tokenTransfer(instruction, own);
    case ASSOCIATED_TOKEN_PROGRAM:
      return createdAccount(instruction, own);
    default:
      return refuse('the message calls a program that Imperial does not need');
  }
}

/** What the message does, in turn, once it is known that the wallet alone pays and signs it. */
export function readImperialMessage(message: Uint8Array, wallet: string): ImperialStep[] {
  const { signers, keys, instructions } = readSolanaMessage(message);
  if (signers !== 1 || keys[0] !== wallet) refuse('the message must be paid and signed by this wallet alone');
  const own = imperialAccounts(wallet);
  const budget: Budget = { limit: undefined, price: 0n };
  const steps: ImperialStep[] = [];
  for (const instruction of instructions) {
    if (instruction.program === COMPUTE_BUDGET_PROGRAM) readBudget(instruction, budget);
    else steps.push(stepOf(instruction, own));
  }
  checkBudget(budget);
  return steps;
}

/** One deposit, after what opens the account the first time; returns the USDC it moves, in base units. */
export function parseImperialDeposit(message: Uint8Array, wallet: string): bigint {
  const steps = readImperialMessage(message, wallet);
  const last = steps.at(-1);
  const before = steps.slice(0, -1).map((s) => s.kind);
  if (last?.kind !== 'deposit') return refuse('the message must end with exactly one deposit');
  if (before.some((kind) => kind !== 'open' && kind !== 'create') || new Set(before).size !== before.length) {
    refuse('a deposit may only open its own account before');
  }
  if (last.amount < MIN_IMPERIAL_DEPOSIT) refuse('the smallest deposit is 1 USDC');
  return last.amount;
}

/** A withdrawal to the wallet or a change of its trading key: the only instruction of the message. */
export function parseImperialCall(
  message: Uint8Array,
  wallet: string,
): Extract<ImperialStep, { kind: 'withdraw' | 'trading-key' }> {
  const [step, ...others] = readImperialMessage(message, wallet);
  if (others.length > 0 || (step?.kind !== 'withdraw' && step?.kind !== 'trading-key')) {
    return refuse('the message must hold one withdrawal or one change of the trading key');
  }
  if (step.kind === 'withdraw' && step.amount === 0n) refuse('the withdrawal moves nothing');
  return step;
}
