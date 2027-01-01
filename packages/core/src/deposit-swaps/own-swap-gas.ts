import type { ChainId } from '../ids/caip.ts';
import { OWN_SWAP_SOLANA } from './own-swap.ts';
import type { AccountRents } from './token-accounts.ts';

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

/** Lamports, for the fees of an address: many times what they take on a usual day. What is not used comes back. */
const FEES = 600_000n;

const onSolana = ({ least, token }: AccountRents): OwnSwapGas => ({
  // The account of what is bought, or for a moment that of SOL itself.
  swap: least + token + FEES,
  send: least + FEES,
  // The account of who receives, when they have none yet.
  more: token + FEES,
  // Two accounts at a time: that of SOL gives its place to the recipient's.
  reserve: least + 2n * token + FEES,
});

/**
 * Whether an address is sent gas before its step is even tried. The gas price moves all the time and an approval spends
 * some, so on EVM chains what was sent once is soon a little less than `needed`: down to the price of the moment, without
 * its double, the step is tried as it is. Its simulation tells when that is not enough. On Solana the amounts are fixed.
 */
export function lacksOwnSwapGas(chain: ChainId, held: bigint, needed: bigint): boolean {
  return held < (chain === OWN_SWAP_SOLANA ? needed : needed / FEE_ROOM);
}

export interface OwnSwapGasReads {
  /** What a unit of gas costs now, tip included; not asked on Solana. */
  readonly gasPrice: (chain: ChainId) => Promise<bigint>;
  /** What accounts hold on Solana: the network lowers it from time to time. */
  readonly rents: (chain: ChainId) => Promise<AccountRents>;
}

export async function ownSwapGas(chain: ChainId, { gasPrice, rents }: OwnSwapGasReads): Promise<OwnSwapGas> {
  if (chain === OWN_SWAP_SOLANA) return onSolana(await rents(chain));
  const price = (await gasPrice(chain)) * FEE_ROOM;
  const [swap, send] = [SWAP_GAS * price, SEND_GAS * price];
  return { swap, send, more: swap, reserve: swap };
}
