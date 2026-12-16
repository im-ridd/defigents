import type { ChainId } from '../ids/caip.ts';
import type { ChainScopedProvider } from '../portfolio/ports.ts';
import type { SwapApproval, SwapCall } from '../trading/swap.ts';

/**
 * Calls of managed wallets to contracts and programs (Agents 3-8): a route's swap, a token's
 * approval. Like a transfer, the chain's adapter turns the call into a transaction (nonce, fees,
 * blockhash, compute budget), simulates it and hands it to the signer; it never signs. The same
 * adapters broadcast it and follow it (`TransferProvider`). A call that cannot happen is a
 * `TransferRefusedError`; an outage is any other error.
 */

export interface CallDraft {
  readonly chain: ChainId;
  /** The wallet that sends it and pays the fee, as the family writes it. */
  readonly from: string;
  readonly call: SwapCall;
}

/** A call ready for the signer, already simulated against the chain. */
export interface UnsignedCall {
  readonly chain: ChainId;
  /** Expected network fee in the chain's coin, base units. */
  readonly fee: bigint;
  /** The most it can cost. */
  readonly maxFee: bigint;
  /** Unsigned transaction: `0x` hex (EVM) or base64 message (Solana). */
  readonly transaction: string;
}

export interface ChainCallProvider extends ChainScopedProvider {
  prepareCall(draft: CallDraft): Promise<UnsignedCall>;
  /** What `spender` may still take of `owner`'s ERC-20 `token` (lowercase addresses). EVM only. */
  allowance(chain: ChainId, token: string, owner: string, spender: string): Promise<bigint>;
}

const APPROVE_SELECTOR = '095ea7b3';
const MAX_UINT256 = (1n << 256n) - 1n;

function word(hex: string): string {
  return hex.padStart(64, '0');
}

/** `approve(spender, amount)` of an ERC-20 token: exact amount, zero to take an allowance back. */
export function approvalCall(approval: SwapApproval): SwapCall {
  if (!/^0x[0-9a-f]{40}$/u.test(approval.token) || !/^0x[0-9a-f]{40}$/u.test(approval.spender)) {
    throw new RangeError('token and spender must be lowercase addresses');
  }
  if (approval.amount < 0n || approval.amount > MAX_UINT256) throw new RangeError('amount out of range');
  return {
    family: 'eip155',
    to: approval.token,
    data: `0x${APPROVE_SELECTOR}${word(approval.spender.slice(2))}${word(approval.amount.toString(16))}`,
    value: 0n,
  };
}
