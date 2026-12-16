import type { PrepareSwapResult } from '@defigents/jobs';
import { errorText, log } from './log.ts';
import {
  SignerRefusedError,
  SignerUnavailableError,
  type SignedChainTransaction,
  type SwapSigner,
  type SwapTransaction,
} from './signer-client.ts';
import { SwapNetworkUnavailableError, type SwapNetwork } from './swap-network.ts';
import type { StoredSwap, SwapStore } from './swap-store.ts';
import type { EngineStore, EngineWallet, WalletRef } from './store.ts';

/**
 * Swaps of one managed wallet (Agents 3-8b, ADR 0042). Each round moves every live swap one step:
 * a pending swap asks the worker for its next transaction (the token's approval, or the swap on a
 * fresh route that still gives the mandate's minimum), has the signer sign it, writes the hash and
 * only then broadcasts it; a sent one asks where its transaction stands. One swap at a time per
 * chain, oldest first: the nonce is the chain's. Rounds run on their own, beside the venue's work:
 * a route takes seconds, and the managed exits do not wait for it.
 */

export interface SwapDeps {
  readonly store: SwapStore;
  readonly wallets: Pick<EngineStore, 'wallet'>;
  readonly signer: SwapSigner;
  readonly network: SwapNetwork;
  readonly now: () => Date;
}

/** A transaction on its way is looked up at most this often. */
const LOOK_EVERY_MS = 10_000;
const MAX_REASON = 300;

type Refused = Extract<PrepareSwapResult, { status: 'refused' }>;

const REFUSALS: Record<Refused['reason'], string> = {
  'price-moved': 'the price moved: no route gives at least your minimum any more',
  'no-route': 'no route serves this pair right now',
  'insufficient-funds': 'not enough funds for the swap and its network fee',
  unsupported: 'swaps are not available on this network',
  rejected: 'the network would reject it',
};

function refusalText(refused: Refused): string {
  const text = REFUSALS[refused.reason];
  return refused.reason === 'rejected' && refused.message !== '' ? `${text} (${refused.message})` : text;
}

/** The wallet's address on the swap's chain; null when it has none there. */
export function addressOn(wallet: EngineWallet, chain: string): string | null {
  if (chain.startsWith('solana:')) return wallet.solanaAddress;
  if (chain.startsWith('eip155:')) return wallet.address;
  return null;
}

export class SwapExecutor {
  readonly #deps: SwapDeps;
  readonly #ref: WalletRef;
  /** False once the lease may have expired: from then on nothing more is signed. */
  readonly #leaseValid: () => boolean;
  /** When each transaction was last looked up. */
  readonly #lookedAt = new Map<string, number>();
  #running: Promise<void> | undefined;

  constructor(deps: SwapDeps, ref: WalletRef, leaseValid: () => boolean) {
    this.#deps = deps;
    this.#ref = ref;
    this.#leaseValid = leaseValid;
  }

  /** Starts a round unless one is under way; never waits for it. */
  kick(): void {
    this.#running ??= this.run()
      .catch((error: unknown) => {
        log.warn('swaps failed', { walletId: this.#ref.walletId, error: errorText(error) });
      })
      .finally(() => {
        this.#running = undefined;
      });
  }

  /** Resolves when the round under way is over. */
  async idle(): Promise<void> {
    await this.#running;
  }

  /** One round over the wallet's live swaps. */
  async run(): Promise<void> {
    const swaps = await this.#deps.store.liveSwaps(this.#ref);
    if (swaps.length === 0) return;
    const wallet = await this.#deps.wallets.wallet(this.#ref);
    if (!wallet) return;
    const hashes = new Set(swaps.flatMap((s) => [s.approveTxHash, s.txHash]));
    for (const hash of this.#lookedAt.keys()) if (!hashes.has(hash)) this.#lookedAt.delete(hash);
    const busy = new Set<string>();
    for (const swap of swaps) {
      const first = !busy.has(swap.chain);
      busy.add(swap.chain);
      try {
        // The ones waiting behind another on the same chain may still be cancelled or run out of time.
        await (first ? this.#step(wallet, swap) : this.#endIfDue(swap));
      } catch (error) {
        log.warn('swap step failed', { walletId: this.#ref.walletId, swapId: swap.id, error: errorText(error) });
      }
    }
  }

  async #step(wallet: EngineWallet, swap: StoredSwap): Promise<void> {
    switch (swap.status) {
      case 'pending':
        await this.#pending(wallet, swap);
        return;
      case 'approving':
        await this.#approving(swap);
        return;
      case 'sent':
        await this.#sent(swap);
        return;
    }
  }

  /** Ends a swap that was cancelled or ran out of time before it was sent; true when it did. */
  async #endIfDue(swap: StoredSwap): Promise<boolean> {
    if (swap.status === 'sent') return false;
    if (swap.cancelRequested) {
      await this.#deps.store.finish(this.#ref, swap.id, { status: 'cancelled', reason: null });
      return true;
    }
    if (this.#deps.now() >= swap.expiresAt) {
      await this.#deps.store.finish(this.#ref, swap.id, {
        status: 'expired',
        reason: 'the network or the signer did not answer in time',
      });
      return true;
    }
    return false;
  }

  async #fail(swap: StoredSwap, reason: string): Promise<void> {
    await this.#deps.store.finish(this.#ref, swap.id, { status: 'failed', reason: reason.slice(0, MAX_REASON) });
  }

  /** Why a pending swap cannot go on at all, if it cannot. */
  #blocker(wallet: EngineWallet, swap: StoredSwap): string | undefined {
    if (wallet.paused) return 'Agents is paused for this wallet';
    if (addressOn(wallet, swap.chain) === null) return 'the wallet has no address on this network';
    if (swap.mandateId === null) return 'its mandate is gone';
    return undefined;
  }

  async #pending(wallet: EngineWallet, swap: StoredSwap): Promise<void> {
    if (await this.#endIfDue(swap)) return;
    const blocker = this.#blocker(wallet, swap);
    if (blocker !== undefined) {
      await this.#fail(swap, blocker);
      return;
    }
    const address = addressOn(wallet, swap.chain);
    if (address === null || swap.mandateId === null || !this.#leaseValid()) return;
    let prepared: PrepareSwapResult;
    try {
      prepared = await this.#deps.network.prepare({
        chain: swap.chain,
        wallet: address,
        sell: swap.sell,
        buy: swap.buy,
        amount: swap.amount.toString(),
        slippageBps: swap.slippageBps,
        minimum: swap.minBuy.toString(),
      });
    } catch (error) {
      if (!(error instanceof SwapNetworkUnavailableError)) throw error;
      log.warn('swap waits for the worker', { walletId: this.#ref.walletId, swapId: swap.id });
      return;
    }
    if (prepared.status === 'refused') {
      await this.#fail(swap, refusalText(prepared));
      return;
    }
    const request: SwapTransaction = {
      ...this.#ref,
      mandateId: swap.mandateId,
      chain: swap.chain,
      transaction: prepared.transaction,
    };
    if (prepared.status === 'approve') {
      const signed = await this.#signed(swap, () => this.#deps.signer.signApproval(request));
      if (signed && (await this.#deps.store.approving(this.#ref, swap.id, signed.hash, this.#deps.now()))) {
        await this.#broadcast(swap, signed, 'approval');
      }
      return;
    }
    const signed = await this.#signed(swap, () => this.#deps.signer.signSwap(request));
    if (!signed) return;
    const sent = {
      hash: signed.hash,
      sentAt: this.#deps.now(),
      provider: prepared.provider,
      router: prepared.router,
      routeMinBuy: BigInt(prepared.minBuy),
      fee: BigInt(prepared.fee),
    };
    if (await this.#deps.store.sent(this.#ref, swap.id, sent)) await this.#broadcast(swap, signed, 'swap');
  }

  /** The signed transaction; undefined when the signer refused it (the swap fails) or did not answer. */
  async #signed(
    swap: StoredSwap,
    sign: () => Promise<SignedChainTransaction>,
  ): Promise<SignedChainTransaction | undefined> {
    if (!this.#leaseValid()) return undefined;
    try {
      return await sign();
    } catch (error) {
      if (error instanceof SignerRefusedError) {
        await this.#fail(swap, `the signer refused it: ${error.message}`);
        return undefined;
      }
      if (error instanceof SignerUnavailableError) {
        log.warn('swap waits for the signer', { walletId: this.#ref.walletId, swapId: swap.id });
        return undefined;
      }
      throw error;
    }
  }

  async #broadcast(swap: StoredSwap, signed: SignedChainTransaction, what: 'approval' | 'swap'): Promise<void> {
    const result = await this.#deps.network.broadcast({ chain: swap.chain, signed: signed.signed });
    // No answer: the bytes may have gone out; the hash tells in the next rounds.
    if (result === undefined) return;
    if (result.status === 'refused') {
      await this.#fail(swap, `the network refused the ${what}: ${result.message}`);
      return;
    }
    if (result.hash.toLowerCase() !== signed.hash.toLowerCase()) {
      log.warn('broadcast hash differs from the signed one', { walletId: this.#ref.walletId, swapId: swap.id });
    }
  }

  async #approving(swap: StoredSwap): Promise<void> {
    if (await this.#endIfDue(swap)) return;
    const status = await this.#look(swap, swap.approveTxHash, swap.approveSentAt);
    if (status === 'failed') {
      await this.#fail(swap, 'its approval failed on-chain');
    } else if (status === 'confirmed' || status === 'dropped') {
      // Done, or never included: either way the next round asks for a fresh route (and approval).
      await this.#deps.store.backToPending(this.#ref, swap.id);
    }
  }

  async #sent(swap: StoredSwap): Promise<void> {
    const status = await this.#look(swap, swap.txHash, swap.sentAt);
    if (status === 'confirmed') {
      await this.#deps.store.finish(this.#ref, swap.id, { status: 'confirmed', reason: null });
    } else if (status === 'failed') {
      await this.#fail(swap, 'it failed on-chain; its network fee was spent');
    } else if (status === 'dropped') {
      await this.#fail(swap, 'the network never included it; nothing was spent');
    }
  }

  /** Where a sent transaction stands; undefined when it was looked up a moment ago or no one answered. */
  async #look(swap: StoredSwap, hash: string | null, sentAt: Date | null) {
    if (hash === null || sentAt === null) return 'dropped' as const;
    const now = this.#deps.now().getTime();
    const last = this.#lookedAt.get(hash);
    if (last !== undefined && now - last < LOOK_EVERY_MS) return undefined;
    this.#lookedAt.set(hash, now);
    const result = await this.#deps.network.status({ chain: swap.chain, hash, sentAt: sentAt.toISOString() });
    return result?.status;
  }
}
