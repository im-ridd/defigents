import { TransactionRefusedError } from '../errors.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  checkBudget,
  COMPUTE_BUDGET_PROGRAM,
  readBudget,
  readSolanaMessage,
  SPL_2022_PROGRAM,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
  type Budget,
  type ReadInstruction,
} from '../signing/solana.ts';

/**
 * Swaps on Solana through Jupiter (ADR 0042, Agents 3-8), read from the message the worker compiled.
 * Every instruction must be one the swap needs: compute budget, the wallet's own token accounts,
 * wrapping and unwrapping its SOL, and one Jupiter route with exact input. The wallet's accounts the
 * route reads and pays must be written out in the message: one taken from a lookup table is refused.
 */

export const JUPITER_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
/** Wrapped SOL: the route sells and buys SOL through the wallet's own wrapped-SOL account. */
export const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
/** A swap through several pools needs more than a transfer; the priority fee keeps the transfer's ceiling. */
export const MAX_SWAP_COMPUTE_UNITS = 1_400_000n;

const TOKEN_PROGRAMS = new Set([SPL_CLASSIC_PROGRAM, SPL_2022_PROGRAM]);
const SYSTEM_TRANSFER = 2;
const TRANSFER = 3;
const CLOSE_ACCOUNT = 9;
const SYNC_NATIVE = 17;
const BPS = 10_000n;

/**
 * The exact-input routes (Anchor discriminators) and where their fields are: the fixed arguments
 * start at `offset` (in_amount u64, quoted_out u64, slippage_bps u16, platform_fee_bps u16,
 * positive_slippage_bps u16); the accounts at the indices given. `route_v2` may name a different
 * destination at index 7: it must be "none" (the program's own id).
 */
const ROUTES = new Map([
  ['bb64facc31c4af14', { offset: 8, authority: 0, source: 1, destination: 2, otherDestination: 7 }],
  ['d19853937cfed8e9', { offset: 9, authority: 1, source: 2, destination: 5, otherDestination: undefined }],
]);

/** What a Jupiter swap moves for the wallet. Accounts are checked against the mandate's assets by the caller. */
export interface SolanaSwap {
  /** The wallet's token account the route sells from, and the one it pays into. */
  source: string;
  destination: string;
  amountIn: bigint;
  minOut: bigint;
  /** Lamports moved into the wallet's wrapped-SOL account to be sold. */
  wrapped: bigint;
  /**
   * What the message proves to be in `destination` after the route, or zero. The route alone proves nothing: Jupiter
   * lets its pools pay an account other than the one it names (simulated on mainnet, 2026-12-30).
   */
  proven: bigint;
}

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

type Route = Omit<SolanaSwap, 'wrapped' | 'proven'>;

interface Scan {
  wallet: string;
  wrappedSol: string;
  budget: Budget;
  wrapped: bigint;
  route: Route | undefined;
  proven: bigint;
}

function u16(data: Uint8Array, at: number): number {
  return Buffer.from(data).readUInt16LE(at);
}

function u64(data: Uint8Array, at: number): bigint {
  return Buffer.from(data).readBigUInt64LE(at);
}

function route(instruction: ReadInstruction, wallet: string): Route {
  const { data, accounts } = instruction;
  const layout = ROUTES.get(Buffer.from(data.subarray(0, 8)).toString('hex'));
  if (layout === undefined) return refuse('the Jupiter instruction is not an exact-input route');
  if (data.length < layout.offset + 26) refuse('the Jupiter instruction is cut short');
  if (accounts[layout.authority] !== wallet) refuse('the route is not authorised by this wallet');
  if (layout.otherDestination !== undefined && accounts[layout.otherDestination] !== JUPITER_PROGRAM) {
    refuse('the route pays an account other than the wallet’s');
  }
  const source = accounts[layout.source];
  const destination = accounts[layout.destination];
  if (source === undefined || destination === undefined) refuse('the wallet’s accounts must be written in the message');
  const amountIn = u64(data, layout.offset);
  const quoted = u64(data, layout.offset + 8);
  const slippage = BigInt(u16(data, layout.offset + 16));
  if (u16(data, layout.offset + 18) !== 0 || u16(data, layout.offset + 20) !== 0) refuse('the route pays a fee');
  if (slippage >= BPS) refuse('the route allows any slippage');
  const minOut = quoted - (quoted * slippage) / BPS;
  if (amountIn === 0n || minOut === 0n) refuse('the route has no amount or no least output');
  return { source: source ?? '', destination: destination ?? '', amountIn, minOut };
}

/** The wallet's own token account, created idempotently and paid by the wallet. */
function ownAccount(instruction: ReadInstruction, wallet: string): void {
  const { data, accounts } = instruction;
  if (data.length > 1 || (data.length === 1 && data[0] !== 1))
    refuse('only the creation of a token account is allowed');
  const [funder, , owner, , system, program] = accounts;
  const fits =
    accounts.length === 6 &&
    funder === wallet &&
    owner === wallet &&
    system === SYSTEM_PROGRAM &&
    TOKEN_PROGRAMS.has(program ?? '');
  if (!fits) refuse('a token account may be created only for this wallet, paid by it');
}

/** SOL moved from the wallet into its own wrapped-SOL account, to be sold. */
function wrap(instruction: ReadInstruction, scan: Scan): void {
  const { data, accounts } = instruction;
  if (data.length !== 12 || Buffer.from(data).readUInt32LE(0) !== SYSTEM_TRANSFER) {
    refuse('only wrapping SOL may use the system program');
  }
  if (accounts.length !== 2 || accounts[0] !== scan.wallet || accounts[1] !== scan.wrappedSol) {
    refuse('SOL may move only into the wallet’s own wrapped-SOL account');
  }
  scan.wrapped += u64(data, 4);
}

/**
 * A transfer from the account the route names to itself: it moves nothing, and the token program refuses the whole
 * message when the account holds less than that. What an account proves only counts after the route.
 */
function proof(instruction: ReadInstruction, scan: Scan): boolean {
  const { data, accounts } = instruction;
  const [from, to, owner] = accounts;
  const destination = scan.route?.destination;
  if (data.length !== 9 || data[0] !== TRANSFER || destination === undefined) return false;
  if (accounts.length !== 3 || from !== destination || to !== destination || owner !== scan.wallet) return false;
  scan.proven = u64(data, 1);
  return true;
}

/** `SyncNative` of, or `CloseAccount` back to the wallet of, its own wrapped-SOL account. */
function wrappedSolAccount(instruction: ReadInstruction, scan: Scan): void {
  const { data, accounts } = instruction;
  const { wallet, wrappedSol } = scan;
  const sync = data.length === 1 && data[0] === SYNC_NATIVE && accounts.length === 1 && accounts[0] === wrappedSol;
  const close =
    data.length === 1 &&
    data[0] === CLOSE_ACCOUNT &&
    accounts.length === 3 &&
    accounts[0] === wrappedSol &&
    accounts[1] === wallet &&
    accounts[2] === wallet;
  if (!sync && !close) refuse('the token program may only wrap or unwrap the wallet’s SOL');
}

function scanInstruction(instruction: ReadInstruction, scan: Scan): void {
  switch (instruction.program) {
    case COMPUTE_BUDGET_PROGRAM:
      readBudget(instruction, scan.budget);
      return;
    case ASSOCIATED_TOKEN_PROGRAM:
      ownAccount(instruction, scan.wallet);
      return;
    case SYSTEM_PROGRAM:
      wrap(instruction, scan);
      return;
    case SPL_CLASSIC_PROGRAM:
      if (!proof(instruction, scan)) wrappedSolAccount(instruction, scan);
      return;
    case SPL_2022_PROGRAM:
      if (!proof(instruction, scan)) refuse('the token program may only prove what the wallet received');
      return;
    case JUPITER_PROGRAM:
      if (scan.route !== undefined) refuse('the message holds more than one swap');
      scan.route = route(instruction, scan.wallet);
      return;
    default:
      refuse('the message calls a program a swap does not need');
  }
}

/** Reads a legacy or v0 message signed only by `wallet` that holds one Jupiter swap and what it needs. */
export function decodeJupiterSwap(message: Uint8Array, wallet: string): SolanaSwap {
  const { signers, keys, instructions } = readSolanaMessage(message);
  if (signers !== 1 || keys[0] !== wallet) refuse('the message must be paid and signed by this wallet alone');
  const scan: Scan = {
    wallet,
    wrappedSol: associatedTokenAccount(wallet, WRAPPED_SOL, SPL_CLASSIC_PROGRAM),
    budget: { limit: undefined, price: 0n },
    wrapped: 0n,
    route: undefined,
    proven: 0n,
  };
  for (const instruction of instructions) scanInstruction(instruction, scan);
  checkBudget(scan.budget, MAX_SWAP_COMPUTE_UNITS);
  const found = scan.route ?? refuse('the message holds no swap');
  if (scan.wrapped > found.amountIn) refuse('more SOL is wrapped than the swap sells');
  return { ...found, wrapped: scan.wrapped, proven: scan.proven };
}

/** Whether `account` is the wallet's associated account for `mint`, under either token program. */
export function isOwnAccount(account: string, wallet: string, mint: string): boolean {
  return [...TOKEN_PROGRAMS].some((program) => associatedTokenAccount(wallet, mint, program) === account);
}
