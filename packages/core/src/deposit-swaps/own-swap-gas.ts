import type { ChainId } from '../ids/caip.ts';
import { OWN_SWAP_SOLANA } from './own-swap.ts';

/**
 * The network's own coin that an address of ours needs for what it signs (ADR 0063), in base units. For a token it
 * comes from the gas wallet; a deposit in the coin itself pays for its own, so less than all of it is swapped.
 */
export interface OwnSwapGas {
  /** To approve and swap. */
  readonly swap: bigint;
  /** To send a coin on, to who receives or back. */
  readonly send: bigint;
  /** Sent on top when what was there turned out not to be enough. */
  readonly more: bigint;
  /** What stays out of a swap that sells the network's own coin, to pay for it and for what follows. */
  readonly reserve: bigint;
}

/** Gas with its margin: an approval and a swap through several pools, and a token sent on. */
const SWAP_GAS = 700_000n;
const SEND_GAS = 100_000n;
/** A transaction must be able to pay twice the gas price of the moment. */
const FEE_ROOM = 2n;

/** Lamports: the least an account may hold, a token account to open (its size in the newer program), and the fees. */
const LEAST = 890_880n;
const TOKEN_ACCOUNT = 2_074_080n;
const FEES = 600_000n;

const ON_SOLANA: OwnSwapGas = {
  // The account of what is bought.
  swap: LEAST + TOKEN_ACCOUNT + FEES,
  send: LEAST + FEES,
  // The account of who receives, when they have none yet.
  more: TOKEN_ACCOUNT + FEES,
  // The two accounts of the swap (one of them for SOL itself, for a moment), and the recipient's.
  reserve: LEAST + 3n * TOKEN_ACCOUNT + 2n * FEES,
};

/**
 * Whether an address is sent gas before its step is even tried. The gas price moves all the time and an approval spends
 * some, so on EVM chains what was sent once is soon a little less than `needed`: down to the price of the moment, without
 * its double, the step is tried as it is. Its simulation tells when that is not enough. On Solana the amounts are fixed.
 */
export function lacksOwnSwapGas(chain: ChainId, held: bigint, needed: bigint): boolean {
  return held < (chain === OWN_SWAP_SOLANA ? needed : needed / FEE_ROOM);
}

/** `gasPrice`: what a unit of gas costs now, tip included; not asked on Solana. */
export async function ownSwapGas(chain: ChainId, gasPrice: (chain: ChainId) => Promise<bigint>): Promise<OwnSwapGas> {
  if (chain === OWN_SWAP_SOLANA) return ON_SOLANA;
  const price = (await gasPrice(chain)) * FEE_ROOM;
  const [swap, send] = [SWAP_GAS * price, SEND_GAS * price];
  return { swap, send, more: swap, reserve: swap };
}
