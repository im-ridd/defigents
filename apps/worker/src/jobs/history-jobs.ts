import type { AssetId, AssetInfo, ChainId, HistoryProvider, HistoryStep, NativeBalanceReader } from '@defigents/core';
import { HISTORY_JOB, historyJobId, historyRefSchema, type HistoryJobData } from '@defigents/jobs';
import type { Job, Queue } from 'bullmq';
import type { HistoryStore } from '../history-store.ts';
import { errorText, log } from '../log.ts';
import type { PortfolioStore, WalletRef } from '../store.ts';
import { checkNativeBalance } from './balance-check.ts';
import { describeAssets } from './portfolio-jobs.ts';
import { isStepDue } from './step-due.ts';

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
 * A step planned after a balance change waits this long: the indexers of the history providers
 * may be a few blocks behind the node that read the balance.
 */
const AFTER_CHANGE_DELAY_MS = 60_000;

interface StepJob {
  name: string;
  data: HistoryJobData;
  opts: { jobId: string; delay?: number; removeOnComplete: true; removeOnFail: true };
}

/** A step for each chain a provider reads and no step holds yet, under either id. */
async function stepJobs(
  queue: Queue,
  deps: HistoryDependencies,
  ref: WalletRef,
  chains: readonly ChainId[],
  delay?: number,
): Promise<StepJob[]> {
  const jobs: StepJob[] = [];
  for (const chainId of chains) {
    if (!providerFor(deps, chainId)) continue;
    const data = { ...ref, chainId };
    const id = historyJobId(data);
    if ((await queue.getJob(id)) || (await queue.getJob(nextJobId(data)))) continue;
    jobs.push({
      name: HISTORY_JOB.sync,
      data,
      opts: { jobId: id, ...(delay === undefined ? {} : { delay }), removeOnComplete: true, removeOnFail: true },
    });
  }
  return jobs;
}

/**
 * The scheduled plan: a step for the histories that are due (never read, still being filled, the
 * daily pass, a failure to try again). Most rounds plan nothing: the balance changes plan the rest.
 * Failed steps are removed (the error stays in `history_sync`): a failed job kept in the queue
 * would hold its id and block every later step of that wallet and chain.
 */
export async function planHistory(queue: Queue, deps: HistoryDependencies, now: number = Date.now()): Promise<number> {
  const jobs: StepJob[] = [];
  for (const ref of await deps.store.listWalletRefs()) {
    const progress = await deps.history.progress(ref);
    const due = (await deps.store.activeChains(ref)).filter((chain) => isStepDue(progress.get(chain), now));
    jobs.push(...(await stepJobs(queue, deps, ref, due)));
  }
  if (jobs.length > 0) await queue.addBulk(jobs);
  return jobs.length;
}

/**
 * A step for the chains whose balances just changed (or that discovery just found): only then
 * is there something new to read, so a quiet wallet costs nothing between the daily passes.
 */
export async function planHistoryFor(
  queue: Queue,
  deps: HistoryDependencies,
  ref: WalletRef,
  chains: readonly ChainId[],
): Promise<number> {
  const jobs = await stepJobs(queue, deps, ref, chains, AFTER_CHANGE_DELAY_MS);
  if (jobs.length > 0) await queue.addBulk(jobs);
  return jobs.length;
}

/**
 * A step at once where one waits for the indexers after a balance change: someone is waiting for what
 * moved. The one that waits stays, for what this one may not find yet. False when none was waiting.
 */
export async function readHistoryNow(queue: Queue, ref: WalletRef, chainId: ChainId): Promise<boolean> {
  const data = { ...ref, chainId };
  const id = historyJobId(data);
  const waiting = await queue.getJob(id);
  if (!waiting || !(await waiting.isDelayed())) return false;
  await queue.add(HISTORY_JOB.sync, data, { jobId: `${id}-now`, removeOnComplete: true, removeOnFail: true });
  return true;
}

/**
 * BullMQ processor of the history queue: validates job data at the boundary. `backfillPrices`
 * fills the past prices of the assets moved (block 4d).
 */
export function createHistoryProcessor(
  queue: Queue,
  deps: HistoryDependencies,
  chores: Readonly<Record<string, (job: Job) => Promise<number>>>,
): (job: Job) => Promise<unknown> {
  return async (job) => {
    // Jobs that are not a history step (past prices, yields, a backtest): their result is a count.
    const chore = chores[job.name];
    if (chore) {
      const startedAt = Date.now();
      const count = await chore(job);
      log.info('periodic job done', { job: job.name, count, ms: Date.now() - startedAt });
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
