import type { AssetId, AssetInfo, ChainId, HistoryProvider, HistoryStep, NativeBalanceReader } from '@defigents/core';
import { HISTORY_JOB, historyJobId, historyRefSchema, type HistoryJobData } from '@defigents/jobs';
import type { Job, Queue } from 'bullmq';
import type { HistoryStore } from '../history-store.ts';
import { errorText, log } from '../log.ts';
import type { PortfolioStore, WalletRef } from '../store.ts';
import { checkNativeBalance } from './balance-check.ts';
import { describeAssets } from './portfolio-jobs.ts';

/**
 * A history that is still being filled continues right after each step (a short pause keeps the
 * free tiers comfortable); complete ones only catch up when planned.
 */
const NEXT_STEP_DELAY_MS = 2000;

/** The id the next step of a history takes while the current one still holds `historyJobId`. */
const nextJobId = (data: HistoryJobData): string => `${historyJobId(data)}-next`;

export interface HistoryDependencies {
  readonly store: Pick<PortfolioStore, 'listWalletRefs' | 'loadWallet' | 'activeChains' | 'saveAssets'>;
  readonly history: HistoryStore;
  /** In order of preference: the first one that supports a chain reads it. */
  readonly providers: readonly HistoryProvider[];
  /** Native balances at past blocks, for the balance check of complete histories (block 4d). */
  readonly balanceReaders: readonly NativeBalanceReader[];
}

export interface HistoryStepSummary {
  readonly status: 'saved' | 'missing-wallet' | 'unsupported';
  readonly transactions: number;
  readonly complete: boolean;
}

function providerFor(deps: HistoryDependencies, chain: ChainId): HistoryProvider | undefined {
  return deps.providers.find((p) => p.supportsChain(chain));
}

/** Every asset moved gets a row (with the provider's data when it has some), so the UI can format it. */
function assetsOf(step: HistoryStep, source: string): AssetInfo[] {
  const described = new Set<AssetId>(step.assets.map((a) => a.assetId));
  const stubs: AssetInfo[] = [];
  for (const t of step.transactions) {
    for (const id of [t.feeAsset, ...t.movements.map((m) => m.assetId)]) {
      if (described.has(id)) continue;
      described.add(id);
      stubs.push({ assetId: id, provenance: { source, fetchedAt: new Date() } });
    }
  }
  return describeAssets([...step.assets, ...stubs]);
}

/** One bounded step of the history of a wallet on a chain (ADR 0017). */
export async function syncHistory(data: HistoryJobData, deps: HistoryDependencies): Promise<HistoryStepSummary> {
  const ref: WalletRef = { tenantId: data.tenantId, walletId: data.walletId };
  const chain = data.chainId as ChainId;
  const provider = providerFor(deps, chain);
  if (!provider) return { status: 'unsupported', transactions: 0, complete: false };
  const record = await deps.store.loadWallet(ref);
  if (!record) return { status: 'missing-wallet', transactions: 0, complete: false };
  const sync = await deps.history.loadSync(ref, chain);
  try {
    const step = await provider.syncStep({
      wallet: record.wallet,
      chain,
      state: sync?.source === provider.id && sync.state !== '' ? sync.state : undefined,
      known: (hashes) => deps.history.knownHashes(ref, chain, hashes),
      unreadPrograms: (limit) => deps.history.unreadPrograms(ref, chain, provider.id, limit),
    });
    await deps.store.saveAssets(assetsOf(step, provider.id));
    await deps.history.saveStep(ref, chain, { ...step, source: provider.id });
    const checked = step.complete
      ? await checkNativeBalance(ref, record.wallet, chain, { history: deps.history, readers: deps.balanceReaders })
      : false;
    return { status: 'saved', transactions: step.transactions.length, complete: step.complete && checked };
  } catch (error) {
    await deps.history.saveError(ref, chain, provider.id, errorText(error));
    throw error;
  }
}

/**
 * Plans one step for every wallet and active chain a provider can read; already queued ones are
 * skipped, under either id, so two steps of the same history never run together (the queue runs
 * several histories at once). Failed steps are removed (the error stays in `history_sync`): a
 * failed job kept in the queue would hold its id and block every later step of that wallet and chain.
 */
export async function planHistory(
  queue: Queue,
  deps: HistoryDependencies,
  only?: readonly WalletRef[],
): Promise<number> {
  const jobs: {
    name: string;
    data: HistoryJobData;
    opts: { jobId: string; removeOnComplete: true; removeOnFail: true };
  }[] = [];
  // Every wallet at the scheduled round; only some for a manual refresh.
  for (const ref of only ?? (await deps.store.listWalletRefs())) {
    for (const chainId of await deps.store.activeChains(ref)) {
      if (!providerFor(deps, chainId)) continue;
      const data = { ...ref, chainId };
      if (await queue.getJob(nextJobId(data))) continue;
      jobs.push({
        name: HISTORY_JOB.sync,
        data,
        opts: { jobId: historyJobId(data), removeOnComplete: true, removeOnFail: true },
      });
    }
  }
  if (jobs.length > 0) await queue.addBulk(jobs);
  return jobs.length;
}

/**
 * BullMQ processor of the history queue: validates job data at the boundary. `backfillPrices`
 * fills the past prices of the assets moved (block 4d).
 */
export function createHistoryProcessor(
  queue: Queue,
  deps: HistoryDependencies,
  chores: Readonly<Record<string, () => Promise<number>>>,
): (job: Job) => Promise<unknown> {
  return async (job) => {
    // Periodic jobs that are not a history step (past prices, yields): their result is a count.
    const chore = chores[job.name];
    if (chore) {
      const count = await chore();
      log.info('periodic job done', { job: job.name, count });
      return count;
    }
    if (job.name === HISTORY_JOB.plan) {
      const planned = await planHistory(queue, deps);
      log.info('history planned', { steps: planned });
      return planned;
    }
    if (job.name !== HISTORY_JOB.sync) throw new Error(`unknown history job: ${job.name}`);
    const data = historyRefSchema.parse(job.data);
    const summary = await syncHistory(data, deps);
    log.info('history step', { walletId: data.walletId, chainId: data.chainId, ...summary });
    if (summary.status === 'saved' && !summary.complete) {
      // The job running now still holds its id until it completes: alternate between two ids.
      const plain = historyJobId(data);
      await queue.add(HISTORY_JOB.sync, data, {
        jobId: job.id === plain ? nextJobId(data) : plain,
        delay: NEXT_STEP_DELAY_MS,
        removeOnComplete: true,
        removeOnFail: true,
      });
    }
    return summary;
  };
}
