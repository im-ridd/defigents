import type { DecimalString } from '../decimal.ts';
import { assetId, chainId, type AssetId, type ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';
import { SOLANA_SWAP_CHAIN } from './swap-tokens.ts';
import type { VenueKeyBook } from './venue.ts';

/**
 * The money side of Arch (ADR 0060). USDC sent to a deposit address of the wallet's own arrives as aUSD
 * in its trading account. It comes back in two steps: out of the trading account to the wallet on Arch's
 * chain, then through the bridge as USDC on another network.
 */

export const ARCH_USD_DECIMALS = 6;
/** The bridge neither credits nor pays less (base units of USDC). */
export const ARCH_MINIMUM = 10_000_000n;
/** What the bridge keeps of a withdrawal. */
export const ARCH_WITHDRAWAL_FEE = 100_000n;
/** ARCH, in units of 10^-9, that a first withdrawal may need: it opens two or three accounts of the chain. */
export const ARCH_GAS_NEEDED = 30_000n;

/** A network the bridge moves USDC to and from. */
export interface ArchRoute {
  readonly routeId: number;
  readonly chain: ChainId;
  readonly asset: AssetId;
  readonly family: 'eip155' | 'solana';
}

const evmRoute = (routeId: number, reference: string, usdc: string): ArchRoute => {
  const chain = chainId('eip155', reference);
  return { routeId, chain, asset: assetId(chain, 'erc20', usdc), family: 'eip155' };
};

/** Cheapest first. The signer holds its own copy of the numbers. */
export const ARCH_ROUTES: readonly ArchRoute[] = [
  evmRoute(20, '42161', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
  evmRoute(2, '8453', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
  {
    routeId: 19,
    chain: SOLANA_SWAP_CHAIN,
    asset: assetId(SOLANA_SWAP_CHAIN, 'token', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'),
    family: 'solana',
  },
  evmRoute(23, '999', '0xb88339cb7199b77e23db6e890353e22632ba630f'),
  evmRoute(1, '1', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'),
];

export const archRoute = (chain: string): ArchRoute | undefined => ARCH_ROUTES.find((r) => r.chain === chain);

/**
 * The number of a withdrawal through the bridge, from our own id of it (a UUID): asked twice, it is the
 * same withdrawal, which the bridge never pays twice.
 */
export function archWithdrawalNonce(operationId: string): bigint {
  const digits = operationId.replaceAll('-', '');
  if (!/^[0-9a-f]{32}$/i.test(digits)) throw new RangeError('not the id of an operation');
  // The version and variant bits stay out: 60 bits of chance from the end, and 4 from the start.
  return BigInt(`0x${digits.slice(0, 1)}${digits.slice(17)}`);
}

/** The decimals of a deposit from a chain; undefined for a chain the bridge has no USDC on. */
export const archDepositDecimals = (chain: string): number | undefined =>
  archRoute(chain) === undefined ? undefined : ARCH_USD_DECIMALS;

/** What a wallet has on Arch now; amounts in base units of USDC, ARCH in units of 10^-9. */
export interface ArchMoney {
  /** What can leave the trading account now. */
  readonly withdrawable: bigint;
  /** Held by the wallet itself on Arch's chain: a withdrawal half way. */
  readonly inWallet: bigint;
  readonly gas: bigint;
  /** Whether the wallet's aUSD account is open: the first withdrawal opens it. */
  readonly holdsAusd: boolean;
  /** How many times the trading account was withdrawn from: each number pays once. */
  readonly sequence: bigint;
}

/** Who is on the other side of every trade, and what it stands to lose; in dollars. */
export interface ArchMaker {
  readonly capital: DecimalString;
  /** The traders' positions it holds the other side of, longs less shorts. */
  readonly exposure: DecimalString;
}

export interface ArchBridgeState {
  readonly deposits: boolean;
  readonly withdrawals: boolean;
}

/** What the bridge asks a wallet to sign before it gives its deposit addresses. */
export interface ArchChallenge {
  readonly token: string;
  readonly nonce: string;
  /** Seconds. */
  readonly issuedAt: number;
}

/** Where to send USDC for a wallet: one address for the EVM networks, one for Solana. */
export interface ArchDepositAddresses {
  readonly eip155: string;
  readonly solana: string;
}

/** A transaction the signer wrote and signed for Arch's chain; keys and bytes in hex. */
export interface ArchTransaction {
  readonly version: 0;
  readonly signatures: readonly string[];
  readonly message: {
    readonly header: {
      readonly num_required_signatures: number;
      readonly num_readonly_signed_accounts: number;
      readonly num_readonly_unsigned_accounts: number;
    };
    readonly account_keys: readonly string[];
    readonly recent_blockhash: string;
    readonly instructions: readonly {
      readonly program_id_index: number;
      readonly accounts: readonly number[];
      readonly data: string;
    }[];
  };
}

/** `sent`: the chain has it and has not said yet how it went. */
export type ArchSendOutcome = 'done' | 'sent';
/** The gift of ARCH its distributor makes once to a wallet; `sent` may still be on its way. */
export type ArchGasOutcome = 'sent' | 'already-given' | 'refused';

/** A withdrawal through the bridge, read from Arch's chain: `missing` when no transaction asked for it. */
export type ArchWithdrawalState = 'missing' | 'pending' | 'paid' | 'returned';

/** Arch's chain, exchange and bridge for a wallet's money. It never signs. */
export interface ArchMoneyProvider extends Provider {
  money(account: string): Promise<ArchMoney>;
  maker(): Promise<ArchMaker>;
  bridge(): Promise<ArchBridgeState>;
  challenge(account: string): Promise<ArchChallenge>;
  /** Signs in with the wallet's signature; a refusal is a `VenueRefusedError`. */
  depositAddresses(challenge: { token: string; signature: string }): Promise<ArchDepositAddresses>;
  claimGas(account: string): Promise<ArchGasOutcome>;
  /**
   * What a transaction needs besides its terms: the last block, good for a few seconds only (the chain
   * refuses one 150 blocks old, and makes about 37 a second), and the exchange's co-signing key.
   */
  signingFacts(): Promise<{ readonly blockhash: string; readonly operator: string }>;
  /**
   * Sends a signed transaction and waits a few seconds for its outcome. `exchange`: it needs the
   * exchange's signature too, which adds it and sends it. A refusal is a `VenueRefusedError`.
   */
  send(transaction: ArchTransaction, via: 'chain' | 'exchange'): Promise<ArchSendOutcome>;
  withdrawal(account: string, nonce: bigint): Promise<ArchWithdrawalState>;
  /** The keys that may trade for the account: a new one is signed with the next number. */
  tradingKeys(account: string): Promise<VenueKeyBook>;
}
