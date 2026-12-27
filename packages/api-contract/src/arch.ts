import { z } from 'zod';
import { baseUnits, venueAmountBody } from './agents.ts';
import { decimalString } from './portfolio.ts';

/**
 * The money of a managed wallet on Arch (Agents 9-6a, ADR 0060), apart from the other venues: its
 * account is a third key of the wallet, USDC comes in at an address of its own on five networks and
 * leaves through a bridge to one of them.
 */

export const ARCH_CHAINS = [
  'eip155:42161',
  'eip155:8453',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'eip155:999',
  'eip155:1',
] as const;
export const archChain = z.enum(ARCH_CHAINS);
export type ArchChain = z.infer<typeof archChain>;

export const archAccountResponse = z.object({
  /** False for a wallet imported with a single key: the account needs a recovery phrase. */
  possible: z.boolean(),
  /** Null until enabled. */
  account: z
    .object({
      address: z.string(),
      equity: decimalString,
      marginUsed: decimalString,
      /** In base units of USDC: what can leave the trading account now, and what waits in the wallet on Arch. */
      withdrawable: baseUnits,
      inWallet: baseUnits,
      /** Whether it holds the little ARCH a withdrawal costs: deposits are closed until then. */
      canPayFees: z.boolean(),
      depositsOpen: z.boolean(),
      withdrawalsOpen: z.boolean(),
      /** In dollars: the market maker's own money, and the positions it holds against all the traders. */
      maker: z.object({ capital: decimalString, exposure: decimalString }),
    })
    .nullable(),
  /** The networks USDC comes from and goes back to, cheapest first, each with its USDC. */
  networks: z.array(z.object({ chain: archChain, asset: z.string() })),
  /** In base units of USDC: the least that goes in or out, and what a withdrawal costs. */
  minimum: baseUnits,
  withdrawalFee: baseUnits,
});
export type ArchAccountResponse = z.infer<typeof archAccountResponse>;

/** Where to send USDC: one address for the EVM networks, one for Solana. */
export const archDepositAddressesResponse = z.object({ evm: z.string(), solana: z.string() });
export type ArchDepositAddressesResponse = z.infer<typeof archDepositAddressesResponse>;

export const archDepositBody = venueAmountBody.extend({ chain: archChain });
export type ArchDepositBody = z.infer<typeof archDepositBody>;

/** `destination` null: the wallet itself; otherwise an active address of the book, or another managed wallet. */
export const archWithdrawalBody = archDepositBody.extend({ destination: z.string().trim().min(1).max(100).nullable() });
export type ArchWithdrawalBody = z.infer<typeof archWithdrawalBody>;
