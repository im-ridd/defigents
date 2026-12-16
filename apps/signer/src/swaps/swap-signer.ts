import {
  MandateRefusedError,
  PlatformLimitError,
  TransactionRefusedError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import type { SigningKeys } from '../keys/index.ts';
import { MAX_FEE_BY_CHAIN, MAX_TRANSFER_GAS, parseEvmCall, signEvmTransaction } from '../signing/evm.ts';
import { signSolanaMessage } from '../signing/solana.ts';
import type { KeyStore, SigningFamily, VenueRef, WalletRef } from '../vault/key-store.ts';
import { createKeyedQueue, type KeyedQueue } from '../vault/serial.ts';
import type { PlatformCaps, Verdict } from '../venues/policy.ts';
import { evmAssetOf, evmChainOf, SOL_ASSET, SOLANA_CHAIN, solanaMintOf } from './assets.ts';
import { decodeEvmApproval, decodeEvmSwap, MAX_SWAP_GAS } from './evm-routers.ts';
import { decodeJupiterSwap, isOwnAccount, JUPITER_PROGRAM } from './jupiter.ts';
import {
  approvalVerdict,
  swapValue,
  swapVerdict,
  type SwapContext,
  type SwapFacts,
  type SwapMandateRecord,
} from './policy.ts';

/**
 * Signing swaps (ADR 0042, Agents 3-8): the worker builds the transaction, the API or the engine
 * passes it on with the mandate that covers it, and the signer reads it on its own (router, assets,
 * amount, least output, receiver), checks the mandate, the pause and the caps, records it and only
 * then signs. The engine may ask for swaps and approvals; nothing else here.
 */

export interface SwapSignRequest extends WalletRef {
  mandateId: string;
  /** CAIP-2 of the chain: `eip155:<id>` or Solana's mainnet. */
  chain: string;
  /** `0x02…` unsigned EIP-1559 transaction (hex), or a legacy or v0 Solana message (base64). */
  transaction: string;
}

export interface ApprovalSignRequest extends WalletRef {
  /** Null only to take an allowance back. */
  mandateId: string | null;
  chain: string;
  transaction: string;
}

export interface SignedSwap {
  /** Hex (`0x…`) for EVM, base64 for Solana: the bytes to broadcast. */
  signed: string;
  hash: string;
  router: string;
  sold: { asset: string; amount: string };
  bought: { asset: string; minimum: string };
}

export interface SignedApproval {
  signed: string;
  hash: string;
  asset: string;
  spender: string;
  amount: string;
}

export interface SwapSigner {
  swap(request: SwapSignRequest): Promise<SignedSwap>;
  approve(request: ApprovalSignRequest): Promise<SignedApproval>;
}

export interface SwapDeps {
  store: KeyStore;
  caps: PlatformCaps;
  now(): Date;
  signingKeys(ref: WalletRef): Promise<SigningKeys>;
  perWallet?: KeyedQueue;
}

/** A transaction read and named in the mandate's terms, ready to be signed once allowed. */
interface Prepared {
  facts: SwapFacts;
  router: string;
  sign(): { signed: string; hash: string };
}

const HEX = /^0x(?:[0-9a-f]{2})+$/iu;

function evmBytes(transaction: string): Uint8Array {
  if (!HEX.test(transaction)) throw new TransactionRefusedError('the transaction is not hex');
  return Uint8Array.from(Buffer.from(transaction.slice(2), 'hex'));
}

function evmKey(keys: SigningKeys): NonNullable<SigningKeys['evm']> {
  if (!keys.evm) throw new TransactionRefusedError('this wallet has no EVM key');
  return keys.evm;
}

function solanaKey(keys: SigningKeys): NonNullable<SigningKeys['solana']> {
  if (!keys.solana) throw new TransactionRefusedError('this wallet has no Solana key');
  return keys.solana;
}

function enforce(verdict: Verdict): asserts verdict is Extract<Verdict, { kind: 'allowed' }> {
  switch (verdict.kind) {
    case 'allowed':
      return;
    case 'paused':
      throw new WalletPausedError('this wallet is paused: only exits the user set may swap');
    case 'mandate':
      throw new MandateRefusedError(`outside the mandate: ${verdict.reasons.join(', ')}`);
    case 'limit':
      throw new PlatformLimitError(`over a limit of the platform: ${verdict.reasons.join(', ')}`);
  }
}

function prepareEvm(request: SwapSignRequest, chainId: bigint, keys: SigningKeys): Prepared {
  const key = evmKey(keys);
  const parsed = parseEvmCall(evmBytes(request.transaction), MAX_FEE_BY_CHAIN, MAX_SWAP_GAS);
  if (parsed.call.chainId !== chainId) throw new TransactionRefusedError('the transaction is for another chain');
  const swap = decodeEvmSwap(parsed.call);
  if (swap.recipient !== key.address.toLowerCase()) throw new TransactionRefusedError('the swap pays someone else');
  const sellAsset = evmAssetOf(chainId, swap.sell);
  const buyAsset = evmAssetOf(chainId, swap.buy);
  if (sellAsset === undefined || buyAsset === undefined) {
    throw new TransactionRefusedError('the swap moves a coin this chain does not have');
  }
  return {
    facts: { chain: request.chain, sellAsset, buyAsset, amountIn: swap.amountIn, minOut: swap.minOut },
    router: swap.router,
    sign: () => {
      const { signed, hash } = signEvmTransaction(parsed, key.privateKey);
      return { signed: `0x${Buffer.from(signed).toString('hex')}`, hash };
    },
  };
}

/** The wallet's accounts the route uses must be its own accounts of the mandate's two assets. */
function prepareSolana(request: SwapSignRequest, mandate: SwapMandateRecord | undefined, keys: SigningKeys): Prepared {
  const key = solanaKey(keys);
  if (mandate === undefined) throw new MandateRefusedError('outside the mandate: no-mandate');
  const message = Uint8Array.from(Buffer.from(request.transaction, 'base64'));
  const swap = decodeJupiterSwap(message, key.address);
  const sellMint = solanaMintOf(mandate.sellAsset);
  const buyMint = solanaMintOf(mandate.buyAsset);
  if (sellMint === undefined || buyMint === undefined) throw new MandateRefusedError('outside the mandate: market');
  if (!isOwnAccount(swap.source, key.address, sellMint) || !isOwnAccount(swap.destination, key.address, buyMint)) {
    throw new MandateRefusedError('outside the mandate: market');
  }
  if (swap.wrapped > 0n && mandate.sellAsset !== SOL_ASSET) {
    throw new TransactionRefusedError('SOL is wrapped but the swap does not sell SOL');
  }
  return {
    facts: {
      chain: SOLANA_CHAIN,
      sellAsset: mandate.sellAsset,
      buyAsset: mandate.buyAsset,
      amountIn: swap.amountIn,
      minOut: swap.minOut,
    },
    router: JUPITER_PROGRAM,
    sign: () => {
      const { signed, hash } = signSolanaMessage(message, key.seed);
      return { signed: Buffer.from(signed).toString('base64'), hash };
    },
  };
}

function familyOf(chain: string): { family: SigningFamily; chainId: bigint | undefined } {
  if (chain === SOLANA_CHAIN) return { family: 'solana', chainId: undefined };
  const chainId = evmChainOf(chain);
  if (chainId === undefined) throw new TransactionRefusedError('swaps are not signed on this chain');
  return { family: 'eip155', chainId };
}

export function createSwapSigner(deps: SwapDeps): SwapSigner {
  const { store } = deps;
  const perWallet = deps.perWallet ?? createKeyedQueue();

  const pausedState = async (ref: WalletRef, family: SigningFamily): Promise<boolean> => {
    const context = await store.signingContext(ref, family);
    if (context.wallet === 'unavailable') throw new WalletNotFoundError('no active managed wallet here');
    return context.wallet === 'paused';
  };

  /** The swap mandate (a mandate of another kind covers no swap), and what it already sold. */
  const mandateOf = async (ref: WalletRef, id: string | null, now: Date) => {
    const stored = id === null ? undefined : await store.readMandate(id);
    if (stored !== undefined && stored.kind !== 'swap') throw new MandateRefusedError('outside the mandate: kind');
    const signed = await store.signedSoFar(ref, id, now);
    return { mandate: stored, signed };
  };

  const recordRef = (ref: WalletRef, chain: string): VenueRef => ({ ...ref, venue: chain, network: 'mainnet' });

  return {
    swap: (request) => {
      const ref = { tenantId: request.tenantId, walletId: request.walletId };
      return perWallet(`${ref.tenantId}:${ref.walletId}`, async () => {
        const now = deps.now();
        const { family, chainId } = familyOf(request.chain);
        const paused = await pausedState(ref, family);
        const { mandate, signed } = await mandateOf(ref, request.mandateId, now);
        const keys = await deps.signingKeys(ref);
        const prepared =
          chainId === undefined ? prepareSolana(request, mandate, keys) : prepareEvm(request, chainId, keys);
        const { facts } = prepared;
        const prices = await store.latestPrices([facts.sellAsset, facts.buyAsset]);
        const context: SwapContext = { scope: ref, mandate, sold: signed.mandateSold, paused, now };
        const value = swapValue(facts, prices, now);
        const verdict = swapVerdict(facts, { ...context, signed, caps: deps.caps, value });
        enforce(verdict);
        await store.recordSignature({
          ref: recordRef(ref, request.chain),
          purpose: 'swap',
          mandateId: request.mandateId,
          opening: verdict.opening,
          notional: verdict.notional,
          amount: facts.amountIn,
          at: now,
        });
        return {
          ...prepared.sign(),
          router: prepared.router,
          sold: { asset: facts.sellAsset, amount: facts.amountIn.toString() },
          bought: { asset: facts.buyAsset, minimum: facts.minOut.toString() },
        };
      });
    },

    approve: (request) => {
      const ref = { tenantId: request.tenantId, walletId: request.walletId };
      return perWallet(`${ref.tenantId}:${ref.walletId}`, async () => {
        const now = deps.now();
        const chainId = evmChainOf(request.chain);
        if (chainId === undefined) throw new TransactionRefusedError('approvals exist only on EVM chains');
        const paused = await pausedState(ref, 'eip155');
        const key = evmKey(await deps.signingKeys(ref));
        const parsed = parseEvmCall(evmBytes(request.transaction), MAX_FEE_BY_CHAIN, MAX_TRANSFER_GAS);
        if (parsed.call.chainId !== chainId) throw new TransactionRefusedError('the transaction is for another chain');
        const approval = decodeEvmApproval(parsed.call);
        const asset = evmAssetOf(chainId, approval.token) ?? '';
        const { mandate, signed } = await mandateOf(ref, request.mandateId, now);
        const context: SwapContext = { scope: ref, mandate, sold: signed.mandateSold, paused, now };
        enforce(approvalVerdict({ chain: request.chain, asset, amount: approval.amount }, context));
        await store.recordSignature({
          ref: recordRef(ref, request.chain),
          purpose: 'approve',
          mandateId: request.mandateId,
          opening: 0,
          notional: 0n,
          amount: 0n,
          at: now,
        });
        const { signed: bytes, hash } = signEvmTransaction(parsed, key.privateKey);
        return {
          signed: `0x${Buffer.from(bytes).toString('hex')}`,
          hash,
          asset,
          spender: approval.spender,
          amount: approval.amount.toString(),
        };
      });
    },
  };
}
