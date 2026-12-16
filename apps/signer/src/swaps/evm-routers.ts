import { TransactionRefusedError } from '../errors.ts';
import { splitCall, type AbiReader } from '../signing/abi.ts';
import type { EvmCall } from '../signing/evm.ts';

/**
 * The EVM routers the signer signs swaps for (ADR 0042, Agents 3-8), and what it reads in their
 * calls. Only routes whose calldata names the tokens, the amount sold, the least received and the
 * receiver: the router itself reverts unless the receiver gets at least that much.
 */

/** The address EVM routers use for the chain's own coin. */
export const NATIVE_TOKEN = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
/** KyberSwap's MetaAggregationRouterV2, at the same address on its chains (checked 2026-12-16). */
export const KYBERSWAP_ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';
/** Velora's Augustus v6.2, its own spender, at the same address on its chains (checked 2026-12-16). */
export const VELORA_ROUTER = '0x6a000f20005980200259b80c5102003040001068';
const KYBERSWAP_CHAINS = [1, 10, 56, 130, 137, 146, 999, 8453, 42_161, 43_114, 59_144, 80_094];
const VELORA_CHAINS = [1, 10, 56, 100, 130, 137, 999, 8453, 42_161, 43_114];
/** A swap can call many pools: far above a normal route, the fee ceiling of the chain is the real bound. */
export const MAX_SWAP_GAS = 6_000_000n;

/** `swap(SwapExecutionParams)` and `swapSimpleMode(address, SwapDescriptionV2, bytes, bytes)`. */
const KYBER_SWAP = 'e21fd0e9';
const KYBER_SIMPLE = '8af033fb';
/** `swapExactAmountIn(address, GenericData, uint256, bytes, bytes)`. */
const VELORA_EXACT_IN = 'e3ead59e';
/** `approve(address, uint256)` of an ERC-20 token. */
const ERC20_APPROVE = '095ea7b3';
/**
 * Kyber flags refused: partial fill, extra coin, a claim through the permit, gas-token burns. The
 * others only change how the route runs, not what the receiver is owed.
 */
const KYBER_FORBIDDEN_FLAGS = 0x01n | 0x02n | 0x04n | 0x08n | 0x10n;
/** Velora's `partnerAndFee`: partner address in the top 160 bits, fee in the low 14 bits; both empty. */
const VELORA_PARTNER_SHIFT = 96n;
const VELORA_FEE_MASK = 0x3fffn;
const MAX_SOURCE_RECEIVERS = 16;
const W = 32;

const ROUTERS: ReadonlyMap<bigint, ReadonlySet<string>> = new Map(
  [...new Set([...KYBERSWAP_CHAINS, ...VELORA_CHAINS])].map((chain) => [
    BigInt(chain),
    new Set([
      ...(KYBERSWAP_CHAINS.includes(chain) ? [KYBERSWAP_ROUTER] : []),
      ...(VELORA_CHAINS.includes(chain) ? [VELORA_ROUTER] : []),
    ]),
  ]),
);

/** The routers of a chain; empty where no swap may be signed. */
export function routersOf(chainId: bigint): ReadonlySet<string> {
  return ROUTERS.get(chainId) ?? new Set();
}

/** What an EVM swap does, as its calldata says. Tokens are lowercase, the coin is `NATIVE_TOKEN`. */
export interface EvmSwap {
  router: string;
  sell: string;
  buy: string;
  amountIn: bigint;
  minOut: bigint;
  recipient: string;
}

export interface EvmApproval {
  token: string;
  spender: string;
  amount: bigint;
}

const refuse = (message: string): never => {
  throw new TransactionRefusedError(message);
};

/** Kyber's SwapDescriptionV2 at byte `at`: no fee receiver, no permit, no forbidden flag. */
function kyberDescription(reader: AbiReader, at: number): Omit<EvmSwap, 'router'> {
  const amountIn = reader.uint(at + 7 * W);
  const sourceAmounts = reader.offset(at + 3 * W, at);
  const receivers = reader.length(sourceAmounts);
  if (receivers > MAX_SOURCE_RECEIVERS) refuse('the swap pays too many executors');
  let paidOut = 0n;
  for (let i = 1; i <= receivers; i++) paidOut += reader.uint(sourceAmounts + i * W);
  if (paidOut > amountIn) refuse('the swap would take more than it sells');
  if (reader.length(reader.offset(at + 4 * W, at)) !== 0) refuse('the swap pays a fee to someone');
  if (reader.length(reader.offset(at + 10 * W, at)) !== 0) refuse('the swap carries a permit');
  if ((reader.uint(at + 9 * W) & KYBER_FORBIDDEN_FLAGS) !== 0n) refuse('the swap asks for a forbidden mode');
  return {
    sell: reader.address(at),
    buy: reader.address(at + W),
    recipient: reader.address(at + 6 * W),
    amountIn,
    minOut: reader.uint(at + 8 * W),
  };
}

function veloraExactIn(reader: AbiReader): Omit<EvmSwap, 'router'> {
  const partnerAndFee = reader.uint(8 * W);
  if (partnerAndFee >> VELORA_PARTNER_SHIFT !== 0n || (partnerAndFee & VELORA_FEE_MASK) !== 0n) {
    refuse('the swap pays a partner fee');
  }
  if (reader.length(reader.offset(9 * W, 0)) !== 0) refuse('the swap carries a permit');
  return {
    sell: reader.address(W),
    buy: reader.address(2 * W),
    amountIn: reader.uint(3 * W),
    minOut: reader.uint(4 * W),
    recipient: reader.address(7 * W),
  };
}

function decodeRoute(router: string, selector: string, reader: AbiReader): Omit<EvmSwap, 'router'> {
  if (router === KYBERSWAP_ROUTER && selector === KYBER_SWAP) {
    const params = reader.offset(0, 0);
    return kyberDescription(reader, reader.offset(params + 3 * W, params));
  }
  if (router === KYBERSWAP_ROUTER && selector === KYBER_SIMPLE) return kyberDescription(reader, reader.offset(W, 0));
  if (router === VELORA_ROUTER && selector === VELORA_EXACT_IN) return veloraExactIn(reader);
  return refuse('the router function is not one the signer reads');
}

/**
 * Reads a swap through a router of the chain. The coin attached must be exactly the amount sold when
 * the coin is sold, and nothing otherwise; the swap must sell and buy two different assets.
 */
export function decodeEvmSwap(call: EvmCall): EvmSwap {
  if (!routersOf(call.chainId).has(call.to)) refuse('the transaction does not call a router of this chain');
  const { selector, reader } = splitCall(call.data);
  const swap = decodeRoute(call.to, selector, reader);
  if (swap.sell === swap.buy) refuse('the swap sells and buys the same asset');
  if (swap.amountIn === 0n || swap.minOut === 0n) refuse('the swap has no amount or no least output');
  if (call.value !== (swap.sell === NATIVE_TOKEN ? swap.amountIn : 0n))
    refuse('the coin attached is not the amount sold');
  return { router: call.to, ...swap };
}

/** Reads `approve(spender, amount)` on a token, with no coin attached and a router of the chain as spender. */
export function decodeEvmApproval(call: EvmCall): EvmApproval {
  const { selector, reader } = splitCall(call.data);
  if (selector !== ERC20_APPROVE || call.data.length !== 4 + 2 * W) refuse('only an approval can be signed here');
  if (call.value !== 0n) refuse('an approval cannot send the coin');
  const spender = reader.address(0);
  if (!routersOf(call.chainId).has(spender)) refuse('the spender is not a router of this chain');
  return { token: call.to, spender, amount: reader.uint(W) };
}
