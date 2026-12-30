import { TransactionRefusedError } from '../errors.ts';
import type { SigningKeys } from '../keys/index.ts';
import { MAX_FEE_BY_CHAIN, nonceOf, parseEvmCall, signEvmTransaction, type ParsedEvmCall } from '../signing/evm.ts';
import { signSolanaMessage } from '../signing/solana.ts';
import { evmAssetOf, SOL_ASSET, SOLANA_CHAIN, solanaMintOf } from './assets.ts';
import { decodeEvmSwap, MAX_SWAP_GAS } from './evm-routers.ts';
import { decodeJupiterSwap, isOwnAccount, JUPITER_PROGRAM } from './jupiter.ts';
import type { SwapFacts } from './policy.ts';

/** Reading a swap from its transaction, for the wallets of Agents (ADR 0042) and the deposit addresses (ADR 0063). */

/** A swap read and named by its assets, ready to be signed once allowed. */
export interface PreparedSwap {
  facts: SwapFacts;
  router: string;
  /** EVM: of the transactions with the same nonce the chain takes one. Undefined on Solana, which has none. */
  nonce: bigint | undefined;
  sign(): { signed: string; hash: string };
}

type EvmKey = NonNullable<SigningKeys['evm']>;
type SolanaKey = NonNullable<SigningKeys['solana']>;

const HEX = /^0x(?:[0-9a-f]{2})+$/iu;

/** Reads any call on the chain expected, within its fee ceiling. */
export function readEvmCall(transaction: string, chainId: bigint, maxGas: bigint): ParsedEvmCall {
  if (!HEX.test(transaction)) throw new TransactionRefusedError('the transaction is not hex');
  const bytes = Uint8Array.from(Buffer.from(transaction.slice(2), 'hex'));
  const parsed = parseEvmCall(bytes, MAX_FEE_BY_CHAIN, maxGas);
  if (parsed.call.chainId !== chainId) throw new TransactionRefusedError('the transaction is for another chain');
  return parsed;
}

export function signEvmCall(parsed: ParsedEvmCall, { privateKey }: EvmKey): { signed: string; hash: string } {
  const { signed, hash } = signEvmTransaction(parsed, privateKey);
  return { signed: `0x${Buffer.from(signed).toString('hex')}`, hash };
}

/** `recipient` is in lower case: a swap that pays anybody else is refused. */
export function prepareEvmSwap(transaction: string, chainId: bigint, recipient: string, key: EvmKey): PreparedSwap {
  const parsed = readEvmCall(transaction, chainId, MAX_SWAP_GAS);
  const swap = decodeEvmSwap(parsed.call);
  if (swap.recipient !== recipient) throw new TransactionRefusedError('the swap pays someone else');
  const sellAsset = evmAssetOf(chainId, swap.sell);
  const buyAsset = evmAssetOf(chainId, swap.buy);
  if (sellAsset === undefined || buyAsset === undefined) {
    throw new TransactionRefusedError('the swap moves a coin this chain does not have');
  }
  const { amountIn, minOut, router } = swap;
  return {
    facts: { chain: `eip155:${chainId.toString()}`, sellAsset, buyAsset, amountIn, minOut },
    router,
    nonce: nonceOf(parsed),
    sign: () => signEvmCall(parsed, key),
  };
}

/** What a swap on Solana is expected to move: its bytes name accounts, and not coins or people. */
export interface SolanaPair {
  sellAsset: string;
  buyAsset: string;
  /**
   * Whether the message must also prove that the least promised reached the wallet. It proves something only where the
   * wallet had none of the coin before, as an address made for one swap.
   */
  proven: boolean;
}

/** Undefined when it does not go from the wallet's account of one coin to its account of the other. */
export function prepareSolanaSwap(transaction: string, pair: SolanaPair, key: SolanaKey): PreparedSwap | undefined {
  const { sellAsset, buyAsset } = pair;
  const message = Uint8Array.from(Buffer.from(transaction, 'base64'));
  const swap = decodeJupiterSwap(message, key.address);
  const sellMint = solanaMintOf(sellAsset);
  const buyMint = solanaMintOf(buyAsset);
  if (sellMint === undefined || buyMint === undefined) return undefined;
  if (!isOwnAccount(swap.source, key.address, sellMint)) return undefined;
  if (!isOwnAccount(swap.destination, key.address, buyMint)) return undefined;
  if (pair.proven && swap.proven < swap.minOut) {
    throw new TransactionRefusedError('the message does not prove that what is bought arrives');
  }
  if (swap.wrapped > 0n && sellAsset !== SOL_ASSET) {
    throw new TransactionRefusedError('SOL is wrapped but the swap does not sell SOL');
  }
  return {
    facts: { chain: SOLANA_CHAIN, sellAsset, buyAsset, amountIn: swap.amountIn, minOut: swap.minOut },
    router: JUPITER_PROGRAM,
    nonce: undefined,
    sign: () => {
      const { signed, hash } = signSolanaMessage(message, key.seed);
      return { signed: Buffer.from(signed).toString('base64'), hash };
    },
  };
}
