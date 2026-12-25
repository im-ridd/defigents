import { TransactionRefusedError } from '../../errors.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  checkBudget,
  COMPUTE_BUDGET_PROGRAM,
  programAddress,
  readBudget,
  readSolanaMessage,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
  type Budget,
  type ReadInstruction,
} from '../../signing/solana.ts';
import { MIN_PACIFICA_DEPOSIT, PACIFICA_DEPOSIT } from './network.ts';

/** The first 8 bytes of sha256("global:deposit"): how the program names its instruction. */
const DEPOSIT_INSTRUCTION = 'f223c68952e1f2b6';

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

/** Every account of the instruction, in the program's order: only the wallet's own two change. */
export function depositAccounts(wallet: string): string[] {
  const { program, centralState, vault, usdc } = PACIFICA_DEPOSIT;
  return [
    wallet,
    associatedTokenAccount(wallet, usdc, SPL_CLASSIC_PROGRAM),
    centralState,
    vault,
    SPL_CLASSIC_PROGRAM,
    ASSOCIATED_TOKEN_PROGRAM,
    usdc,
    SYSTEM_PROGRAM,
    programAddress([new TextEncoder().encode('__event_authority')], program),
    program,
  ];
}

function depositedAmount(instruction: ReadInstruction, wallet: string): bigint {
  const expected = depositAccounts(wallet);
  const { accounts } = instruction;
  if (accounts.length !== expected.length || expected.some((account, i) => accounts[i] !== account)) {
    refuse('a deposit moves USDC from this wallet to the exchange, nothing else');
  }
  const data = Buffer.from(instruction.data);
  if (data.length !== 16 || data.subarray(0, 8).toString('hex') !== DEPOSIT_INSTRUCTION) {
    refuse('only the deposit instruction of the exchange may be called');
  }
  return data.readBigUInt64LE(8);
}

/**
 * Reads a Solana message and keeps it only if it is one deposit to Pacifica, paid and signed by the
 * wallet alone, with a bounded compute budget. Returns the USDC it moves, in base units.
 */
export function parsePacificaDeposit(message: Uint8Array, wallet: string): bigint {
  const { signers, keys, instructions } = readSolanaMessage(message);
  if (signers !== 1 || keys[0] !== wallet) refuse('the message must be paid and signed by this wallet alone');
  const budget: Budget = { limit: undefined, price: 0n };
  const amounts: bigint[] = [];
  for (const instruction of instructions) {
    if (instruction.program === COMPUTE_BUDGET_PROGRAM) readBudget(instruction, budget);
    else if (instruction.program === PACIFICA_DEPOSIT.program) amounts.push(depositedAmount(instruction, wallet));
    else refuse('the message calls a program a deposit does not need');
  }
  checkBudget(budget);
  const [amount] = amounts;
  if (amounts.length !== 1 || amount === undefined) return refuse('the message must hold exactly one deposit');
  if (amount < MIN_PACIFICA_DEPOSIT) refuse('the exchange does not credit deposits under 10 USDC');
  return amount;
}
