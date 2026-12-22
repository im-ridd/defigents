import {
  compareDecimals,
  decimal,
  evmMoves,
  formatUnits,
  looksLikeSpam,
  parseAssetId,
  valueOf,
  walletAddress,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type DecimalString,
  type HistoryProvider,
  type HistoryStep,
  type MoveAsset,
  type SmartTraderListProvider,
  type TraderAddress,
} from '@defigents/core';
import type { EvmMoveRecord, SmartMoneyListRecord, TrackedBalanceRecord } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import type { FollowedEvmState, FollowedEvmStore, StoredAsset } from '../followed-evm-store.ts';
import { errorText } from '../log.ts';
import { describeAssets, type PortfolioServices } from './portfolio-jobs.ts';
import { eachAddress } from './smart-money-jobs.ts';
import { isStepDue } from './step-due.ts';

/**
 * Followed wallets on EVM chains (ADR 0032): the chains where they are active, their moves from
 * the day they were first followed (never further back) and their balances. Alchemy chains only.
 */

/** The readers of followed EVM wallets: Alchemy only, apart from the user's own wallets' routers. */
export interface FollowedEvmServices {
  /** A history adapter that honours `notBefore`. */
  readonly history: HistoryProvider;
  /** The chains it reads. */
  readonly chains: readonly ChainId[];
  readonly activity: PortfolioServices['activity'];
  readonly balances: PortfolioServices['balances'];
}

export interface FollowedEvmDependencies {
  readonly store: FollowedEvmStore;
  readonly services: FollowedEvmServices;
  readonly prices: PortfolioServices['prices'];
  readonly clock: Clock;
}

/** The chains of an address are checked again after this long. */
export const CHAINS_MAX_AGE_MS = 24 * 3_600_000;
/** A move read within this long is valued at the price of the moment; later ones are marked approximate. */
export const FRESH_MOVE_MS = 3_600_000;
/** Balances worth less are left out (dust). */
export const MIN_BALANCE_USD = decimal('1');
/** Every EVM chain's native coin has 18 decimals. */
const EVM_NATIVE_DECIMALS = 18;

/** Chains of the addresses never checked, or checked more than a day ago; returns how many were checked. */
export async function discoverFollowedChains(deps: FollowedEvmDependencies): Promise<number> {
  const now = deps.clock.now();
  const due = (await deps.store.followed()).filter(
    (s) => s.chainsCheckedAt === null || now - s.chainsCheckedAt.getTime() >= CHAINS_MAX_AGE_MS,
  );
  return eachAddress(
    due,
    async ({ address }) => {
      const report = await deps.services.activity.getActivity(walletAddress('eip155', address), deps.services.chains);
      await deps.store.saveChains(
        address,
        deps.services.chains.filter((c) => report.active.includes(c)),
      );
    },
    (address, error) => deps.store.recordError(address, null, error),
  );
}

/**
 * The chains of an address that can be read: a chain the history no longer covers stays among the
 * stored ones until the daily check.
 */
function readableChains(deps: FollowedEvmDependencies, state: FollowedEvmState): ChainId[] {
  return (state.chains ?? []).filter((chain) => deps.services.chains.includes(chain));
}

function isNative(asset: AssetId): boolean {
  return parseAssetId(asset).assetNamespace === 'slip44';
}

/** What the moves need of each asset: decimals and spam from the step or the database, the price now. */
async function moveAssets(
  deps: FollowedEvmDependencies,
  step: HistoryStep,
): Promise<(asset: AssetId) => MoveAsset | undefined> {
  const ids = [...new Set(step.transactions.flatMap((t) => t.movements.map((m) => m.assetId)))];
  if (ids.length === 0) return () => undefined;
  const described = describeAssets(step.assets);
  await deps.store.saveAssets(described);
  const fromStep = new Map(described.map((a) => [a.assetId, a] as const));
  const stored = await deps.store.assets(ids);
  const prices = await priceMap(deps, ids);
  return (asset) => {
    const info: Partial<StoredAsset & AssetInfo> = fromStep.get(asset) ?? stored.get(asset) ?? {};
    const decimals = info.decimals ?? (isNative(asset) ? EVM_NATIVE_DECIMALS : undefined);
    const spam = info.spam ?? looksLikeSpam({ symbol: info.symbol, name: info.name });
    return { decimals, spam, price: prices.get(asset) };
  };
}

async function priceMap(deps: FollowedEvmDependencies, ids: readonly AssetId[]): Promise<Map<AssetId, DecimalString>> {
  const { prices } = await deps.prices.getPrices(ids);
  return new Map(prices.map((p) => [p.assetId, p.usd] as const));
}

/** One history step of an address on a chain, stored as moves; returns the moves written. */
async function readChain(deps: FollowedEvmDependencies, state: FollowedEvmState, chain: ChainId): Promise<number> {
  const { address } = state;
  const step = await deps.services.history.syncStep({
    wallet: walletAddress('eip155', address),
    chain,
    state: state.sync.get(chain)?.state ?? undefined,
    known: (hashes) => deps.store.knownHashes(address, chain, hashes),
    notBefore: state.since,
  });
  const assetOf = await moveAssets(deps, step);
  const now = deps.clock.now();
  const records = step.transactions.flatMap((tx) =>
    evmMoves(tx, assetOf).map((move): EvmMoveRecord => ({
      ts: tx.timestamp,
      ref: `${tx.hash}:${move.asset}`,
      kind: move.kind,
      asset: move.asset,
      quantity: move.quantity,
      price: move.price ?? null,
      valueUsd: move.value ?? null,
      hash: tx.hash,
      approximate: move.price !== undefined && now - tx.timestamp.getTime() > FRESH_MOVE_MS,
    })),
  );
  return deps.store.saveMoves(address, chain, records, { state: step.state, complete: step.complete });
}

/**
 * A history step on each given chain of an address. A chain that fails is recorded and the others
 * go on; the first failure is returned.
 */
async function readChains(
  deps: FollowedEvmDependencies,
  state: FollowedEvmState,
  chains: readonly ChainId[],
): Promise<{ written: number; failure: Error | undefined }> {
  let written = 0;
  let failure: Error | undefined;
  for (const chain of chains) {
    try {
      written += await readChain(deps, state, chain);
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error(errorText(error));
      await deps.store.recordError(state.address, chain, errorText(error)).catch(() => undefined);
    }
  }
  return { written, failure };
}

/**
 * The scheduled round of the moves: a step on the chains that are due (still being read back to
 * the day the address was followed, the daily pass, a failure to try again). The balances job
 * reads the chains whose holdings moved. The job fails at the end if a chain failed; returns the
 * moves written.
 */
export async function readFollowedEvm(deps: FollowedEvmDependencies): Promise<number> {
  let written = 0;
  let firstFailure: Error | undefined;
  const now = deps.clock.now();
  for (const state of await deps.store.followed()) {
    const due = readableChains(deps, state).filter((chain) => isStepDue(state.sync.get(chain), now));
    const result = await readChains(deps, state, due);
    written += result.written;
    firstFailure ??= result.failure;
  }
  if (firstFailure !== undefined) throw firstFailure;
  return written;
}

/** The balances worth keeping: not spam, priced, at least MIN_BALANCE_USD. */
async function balanceRecords(
  deps: FollowedEvmDependencies,
  address: TraderAddress,
  chains: readonly ChainId[],
): Promise<TrackedBalanceRecord[]> {
  const report = await deps.services.balances.getBalances(walletAddress('eip155', address), chains);
  if (report.balances.length === 0 && report.failed.length > 0) {
    throw new Error(`balances not read on ${String(report.failed.length)} chains`);
  }
  const described = describeAssets(report.assets, report.balances);
  await deps.store.saveAssets(described);
  const spam = new Set(described.filter((a) => a.spam === true).map((a) => a.assetId));
  const held = report.balances.filter((b) => !spam.has(b.assetId) && b.amount.raw > 0n);
  const prices = await priceMap(
    deps,
    held.map((b) => b.assetId),
  );
  return held.flatMap((b): TrackedBalanceRecord[] => {
    const price = prices.get(b.assetId);
    if (price === undefined) return [];
    const value = valueOf(b.amount, price);
    if (compareDecimals(value, MIN_BALANCE_USD) < 0) return [];
    return [
      { chainId: b.chainId, asset: b.assetId, quantity: formatUnits(b.amount), priceUsd: price, valueUsd: value },
    ];
  });
}

/** The chains whose quantities differ from the stored ones: a trade happened there. */
export function movedChains(
  chains: readonly ChainId[],
  before: ReadonlyMap<ChainId, ReadonlyMap<AssetId, string>>,
  now: readonly TrackedBalanceRecord[],
): ChainId[] {
  return chains.filter((chain) => {
    const previous = before.get(chain) ?? new Map<AssetId, string>();
    const current = now.filter((b) => b.chainId === chain);
    return (
      previous.size !== current.length ||
      current.some((b) => {
        const was = previous.get(b.asset as AssetId);
        return was === undefined || compareDecimals(decimal(was), decimal(b.quantity)) !== 0;
      })
    );
  });
}

/**
 * The balances of every followed address on its chains, and a history step right away on the
 * chains where they moved: the moves are read when there are some. Returns how many addresses
 * were read.
 */
export async function readFollowedBalances(deps: FollowedEvmDependencies): Promise<number> {
  const withChains = (await deps.store.followed()).filter((s) => readableChains(deps, s).length > 0);
  return eachAddress(
    withChains,
    async (state) => {
      const chains = readableChains(deps, state);
      const before = await deps.store.balances(state.address);
      const records = await balanceRecords(deps, state.address, chains);
      await deps.store.saveBalances(state.address, records);
      // A chain that fails is recorded on its own and tried again by the round of the moves.
      await readChains(deps, state, movedChains(chains, before, records));
    },
    (address, error) => deps.store.recordError(address, null, error),
  );
}

export interface SmartTraderListDependencies {
  readonly providers: readonly SmartTraderListProvider[];
  /** Replaces a source's list; returns the rows written. */
  readonly save: (source: string, traders: readonly SmartMoneyListRecord[]) => Promise<number>;
}

/** Each provider's smart money list (Nansen), once a day; an empty answer keeps yesterday's. */
export async function refreshSmartTraderLists(deps: SmartTraderListDependencies): Promise<number> {
  let written = 0;
  for (const provider of deps.providers) {
    const traders = await provider.smartTraders();
    const rank = new Map<string, number>();
    const records = traders.map((t): SmartMoneyListRecord => {
      const position = rank.get(t.scope) ?? 0;
      rank.set(t.scope, position + 1);
      return {
        scope: t.scope,
        address: t.address,
        label: t.label ?? null,
        pnlUsd: t.pnl,
        roi: t.roi ?? null,
        trades: t.trades ?? null,
        rank: position,
      };
    });
    if (records.length > 0) written += await deps.save(provider.id, records);
  }
  return written;
}
