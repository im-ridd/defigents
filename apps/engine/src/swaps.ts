import { roundToSignificant, triggerReached } from '@defigents/core';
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
import type { SwapPriceSource } from './swap-prices.ts';
import type { StoredSwap, SwapStore } from './swap-store.ts';
import type { EngineStore, EngineWallet, WalletRef } from './store.ts';

/**
 * Swaps of one managed wallet (Agents 3-8b, ADR 0042). Each round moves every live swap one step:
 * a pending swap asks the worker for its next transaction (the token's approval, or the swap on a
 * fresh route that still gives the mandate's minimum), has the signer sign it, writes the hash and
 * only then broadcasts it; a sent one asks where its transaction stands. One swap at a time per
 * chain, oldest first: the nonce is the chain's. Rounds run on their own, beside the venue's work:
 * a route takes seconds, and the managed exits do not wait for it.
 *
 * An armed order (3-9) waits for its price; once reached it becomes a pending swap like any other.
 * When no route gives its worst price it waits armed again (told once) and is tried a minute later.
 */

export interface SwapDeps {
  readonly store: SwapStore;
  readonly wallets: Pick<EngineStore, 'wallet'>;
  readonly signer: SwapSigner;
  readonly network: SwapNetwork;
  readonly prices: SwapPriceSource;
  readonly now: () => Date;
}

/** A transaction on its way is looked up at most this often. */
const LOOK_EVERY_MS = 10_000;
const MAX_REASON = 300;
/** After a miss (reached, but no route at the worst price), an order is tried again this much later. */
const RETRY_AFTER_MISS_MS = 60_000;
/** A route is good for seconds: refused for its price or by the chain, a fresh one is asked, up to these times. */
const FRESH_ROUTES = 4;
const FRESH_ROUTE_AFTER_MS = 4000;
const PASSING: ReadonlySet<Refused['reason']> = new Set(['price-moved', 'rejected']);
/** The price seen when an order fires, as kept and told: ten figures are plenty. */
const SEEN_FIGURES = 10;

type Refused = Extract<PrepareSwapResult, { status: 'refused' }>;

const REFUSALS: Record<Refused['reason'], string> = {
  'price-moved': 'the price moved past the slippage you accept: nothing was spent, try again',
  'no-route': 'no route serves this pair right now',
  'insufficient-funds': 'not enough funds for the swap and its network fee',
  unsupported: 'swaps are not available on this network',
  rejected: 'the network would reject it',
};

function refusalText(refused: Refused): string {
  const text = REFUSALS[refused.reason];
  return refused.reason === 'rejected' && refused.message !== '' ? `${text} (${refused.message})` : text;
}

function expiryReason(swap: StoredSwap): string {
  if (swap.status !== 'armed') return 'the network or the signer did not answer in time';
  return (swap.trigger?.missedAt ?? null) === null
    ? 'its price was not reached before it expired'
    : 'no route gave your worst price before it expired';
}

/** The wallet's address on the swap's chain; null when it has none there. */
export function addressOn(wallet: EngineWallet, chain: string): string | null {
  if (chain.startsWith('solana:')) return wallet.solanaAddress;
  if (chain.startsWith('eip155:')) return wallet.evmAddress;
  return null;
}

export class SwapExecutor {
  readonly #deps: SwapDeps;
  readonly #ref: WalletRef;
  /** False once the lease may have expired: from then on nothing more is signed. */
  readonly #leaseValid: () => boolean;
  /** When each transaction was last looked up. */
  readonly #lookedAt = new Map<string, number>();
  /** Swaps whose route was refused a moment ago, and when the last one was. */
  readonly #refusals = new Map<string, { readonly times: number; readonly at: number }>();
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

  /** One round over the wallet's armed orders, then its swaps on their way. */
  async run(): Promise<void> {
    let swaps = await this.#deps.store.liveSwaps(this.#ref);
    this.#deps.prices.keepOnly(new Set(swaps.map((s) => s.id)));
    for (const id of this.#refusals.keys()) if (!swaps.some((s) => s.id === id)) this.#refusals.delete(id);
    if (swaps.length === 0) return;
    const wallet = await this.#deps.wallets.wallet(this.#ref);
    if (!wallet) return;
    const hashes = new Set(swaps.flatMap((s) => [s.approveTxHash, s.txHash]));
    for (const hash of this.#lookedAt.keys()) if (!hashes.has(hash)) this.#lookedAt.delete(hash);
    // An order that fires now starts in this same round.
    if (await this.#watch(wallet, swaps)) swaps = await this.#deps.store.liveSwaps(this.#ref);
    await this.#carry(wallet, swaps);
  }

  /** Moves the swaps on their way one step each, one per chain, oldest first. */
  async #carry(wallet: EngineWallet, swaps: readonly StoredSwap[]): Promise<void> {
    const busy = new Set<string>();
    for (const swap of swaps.filter((s) => s.status !== 'armed')) {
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

  /** Looks at the price of every armed order; true when any fired. */
  async #watch(wallet: EngineWallet, swaps: readonly StoredSwap[]): Promise<boolean> {
    let fired = false;
    for (const swap of swaps.filter((s) => s.status === 'armed')) {
      try {
        fired = (await this.#armed(wallet, swap)) || fired;
      } catch (error) {
        log.warn('swap order check failed', { walletId: this.#ref.walletId, swapId: swap.id, error: errorText(error) });
      }
    }
    return fired;
  }

  /** True when the order's price was reached and it became a pending swap. */
  async #armed(wallet: EngineWallet, swap: StoredSwap): Promise<boolean> {
    if (await this.#endIfDue(swap)) return false;
    const { trigger } = swap;
    const address = addressOn(wallet, swap.chain);
    if (trigger === null || address === null) {
      await this.#fail(swap, trigger === null ? 'its price is missing' : 'the wallet has no address on this network');
      return false;
    }
    const now = this.#deps.now();
    // Paused: it keeps waiting (it can still be cancelled or run out of time).
    if (wallet.paused || !this.#leaseValid()) return false;
    if (trigger.missedAt !== null && now.getTime() - trigger.missedAt.getTime() < RETRY_AFTER_MISS_MS) return false;
    const seen = await this.#deps.prices.observe({ ...swap, trigger }, address);
    if (seen === undefined || !triggerReached(trigger.kind, trigger.price, seen.price)) return false;
    const kept = roundToSignificant(seen.price, SEEN_FIGURES, 18, 'down');
    return this.#deps.store.trigger(this.#ref, swap.id, kept, now);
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
      case 'armed':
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
      await this.#deps.store.finish(this.#ref, swap.id, { status: 'expired', reason: expiryReason(swap) });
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
    const refusedAt = this.#refusals.get(swap.id)?.at;
    if (refusedAt !== undefined && this.#deps.now().getTime() - refusedAt < FRESH_ROUTE_AFTER_MS) return;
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
      await this.#refused(swap, prepared);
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

  /** True while a fresh route may still do what the last one could not. */
  #triesAgain(swap: StoredSwap, { reason, message }: Refused): boolean {
    const times = (this.#refusals.get(swap.id)?.times ?? 0) + 1;
    if (!PASSING.has(reason) || times >= FRESH_ROUTES) {
      this.#refusals.delete(swap.id);
      return false;
    }
    this.#refusals.set(swap.id, { times, at: this.#deps.now().getTime() });
    log.info('swap asks a fresh route', { walletId: this.#ref.walletId, swapId: swap.id, reason, message });
    return true;
  }

  /** An order reached but without a route at the user's worst price waits for its price again; the rest fail. */
  async #refused(swap: StoredSwap, refused: Refused): Promise<void> {
    if (refused.reason === 'price-moved' && swap.trigger !== null) {
      await this.#deps.store.rearm(this.#ref, swap.id, this.#deps.now());
      return;
    }
    if (this.#triesAgain(swap, refused)) return;
    await this.#fail(swap, refusalText(refused));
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
      await this.#balancesChanged();
    } else if (status === 'failed') {
      await this.#fail(swap, 'it failed on-chain; its network fee was spent');
      await this.#balancesChanged();
    } else if (status === 'dropped') {
      await this.#fail(swap, 'the network never included it; nothing was spent');
    }
  }

  /** The wallet's balances moved: the worker reads them again, so the page shows them in a moment. */
  async #balancesChanged(): Promise<void> {
    try {
      await this.#deps.network.balancesChanged({ tenantId: this.#ref.tenantId });
    } catch (error) {
      // Not worth failing the round: the next scheduled snapshot reads them anyway.
      log.warn('balances refresh not asked', { walletId: this.#ref.walletId, error: errorText(error) });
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
