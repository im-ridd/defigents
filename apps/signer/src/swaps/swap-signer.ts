import {
  MandateRefusedError,
  PlatformLimitError,
  TransactionRefusedError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import type { SigningKeys } from '../keys/index.ts';
import { MAX_TRANSFER_GAS } from '../signing/evm.ts';
import type { KeyStore, SigningFamily, VenueRef, WalletRef } from '../vault/key-store.ts';
import { createKeyedQueue, type KeyedQueue } from '../vault/serial.ts';
import type { PlatformCaps, Verdict } from '../venues/policy.ts';
import { evmAssetOf, evmChainOf, SOLANA_CHAIN } from './assets.ts';
import { decodeEvmApproval } from './evm-routers.ts';
import { approvalVerdict, swapValue, swapVerdict, type SwapContext, type SwapMandateRecord } from './policy.ts';
import { prepareEvmSwap, prepareSolanaSwap, readEvmCall, signEvmCall, type PreparedSwap } from './prepare.ts';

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

/** The wallet's accounts the route uses must be its own accounts of the mandate's two assets. */
function prepareSolana(
  request: SwapSignRequest,
  mandate: SwapMandateRecord | undefined,
  keys: SigningKeys,
): PreparedSwap {
  const key = solanaKey(keys);
  if (mandate === undefined) throw new MandateRefusedError('outside the mandate: no-mandate');
  const { sellAsset, buyAsset } = mandate;
  const prepared = prepareSolanaSwap(request.transaction, { sellAsset, buyAsset, receiver: key.address }, key);
  if (prepared === undefined) throw new MandateRefusedError('outside the mandate: market');
  return prepared;
}

function prepareEvm(request: SwapSignRequest, chainId: bigint, keys: SigningKeys): PreparedSwap {
  const key = evmKey(keys);
  return prepareEvmSwap(request.transaction, chainId, key.address.toLowerCase(), key);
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
        const parsed = readEvmCall(request.transaction, chainId, MAX_TRANSFER_GAS);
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
        return {
          ...signEvmCall(parsed, key),
          asset,
          spender: approval.spender,
          amount: approval.amount.toString(),
        };
      });
    },
  };
}
