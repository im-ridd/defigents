import {
  classifyTransaction,
  findBalanceGaps,
  type ChainId,
  type LedgerTransaction,
  type NativeBalanceReader,
  type WalletAddress,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { HistoryStore } from '../history-store.ts';
import type { WalletRef } from '../store.ts';

/** Blocks this close to the covered one are left for the next check (they may still be reorganised). */
const FINALITY_BLOCKS = 64n;
/** Balance reads per run: a long history is checked over several runs. */
const MAX_READS = 400;

export interface BalanceCheckDependencies {
  readonly history: Pick<HistoryStore, 'loadSync' | 'nativeFlows' | 'saveBalanceCheck'>;
  /** In order of preference: the first one that supports a chain reads it. */
  readonly readers: readonly NativeBalanceReader[];
}

/**
 * The readers of one chain as one: a call that fails on a reader (Alchemy out of its monthly quota,
 * dRPC down) goes to the next, and the rest of the run stays there. Undefined when none reads the chain.
 */
export function failoverReader(
  readers: readonly NativeBalanceReader[],
  chain: ChainId,
): NativeBalanceReader | undefined {
  const usable = readers.filter((r) => r.supportsChain(chain));
  const [first] = usable;
  if (!first) return undefined;
  let current = 0;
  const attempt = async <T>(call: (reader: NativeBalanceReader) => Promise<T>): Promise<T> => {
    for (;;) {
      const reader = usable[current] ?? first;
      try {
        return await call(reader);
      } catch (error) {
        // Only a provider's failure moves on: anything else is a bug to surface.
        if (!(error instanceof ProviderError) || current >= usable.length - 1) throw error;
        current += 1;
      }
    }
  };
  return {
    get id() {
      return (usable[current] ?? first).id;
    },
    supportsChain: (c) => c === chain,
    nativeAsset: (c) => first.nativeAsset(c),
    balanceAt: (wallet, c, block) => attempt((r) => r.balanceAt(wallet, c, block)),
    blockTime: (c, block) => attempt((r) => r.blockTime(c, block)),
  };
}

/** Hash of a balance change found by the check: one per block, with no transaction of its own. */
export const balanceChangeHash = (block: bigint): string => `virtual-balance-${block.toString()}`;

/**
 * Checks the native balance of a complete history against the chain, block by block (block 4d,
 * ADR 0017). Changes the history does not explain become transactions of their own ("balance
 * change" at that block), so the history adds up to the balance the same way on every chain.
 * Returns false while the check has not reached the covered block yet. Readers fail over in order.
 */
export async function checkNativeBalance(
  ref: WalletRef,
  wallet: WalletAddress,
  chain: ChainId,
  deps: BalanceCheckDependencies,
): Promise<boolean> {
  const reader = failoverReader(deps.readers, chain);
  const sync = await deps.history.loadSync(ref, chain);
  if (!reader || sync?.coveredBlock === undefined) return true;
  const to = sync.coveredBlock - FINALITY_BLOCKS;
  const from = sync.checked ?? { block: -1n, balance: 0n };
  if (to <= from.block) return true;
  const asset = reader.nativeAsset(chain);
  const result = await findBalanceGaps({
    from,
    flows: await deps.history.nativeFlows(ref, chain, asset, from.block, to),
    to,
    balanceAt: (block) => reader.balanceAt(wallet, chain, block),
    maxReads: MAX_READS,
  });
  const transactions: LedgerTransaction[] = [];
  for (const gap of result.gaps) {
    const movements = [{ assetId: asset, delta: gap.delta }];
    transactions.push({
      chainId: chain,
      hash: balanceChangeHash(gap.block),
      blockNumber: gap.block,
      timestamp: await reader.blockTime(chain, gap.block),
      status: 'success',
      movements,
      fee: null,
      feeAsset: asset,
      counterparty: null,
      kind: classifyTransaction('success', movements),
      complete: true,
      source: reader.id,
    });
  }
  await deps.history.saveBalanceCheck(ref, chain, {
    transactions,
    checkpoint: result.checkpoint,
    done: result.done,
  });
  return result.done;
}
