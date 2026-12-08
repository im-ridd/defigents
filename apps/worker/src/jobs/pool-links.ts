import type { PoolLinkProvider } from '@defigents/core';

/** Pools asked per run: with one run an hour, the pools shown are all linked within a day or two. */
export const POOL_LINKS_PER_RUN = 120;
/** A pool's page is asked again after this long: protocols move their apps now and then. */
export const POOL_LINK_MAX_AGE_MS = 30 * 24 * 3_600_000;

export interface PoolLinkAnswer {
  readonly poolId: string;
  readonly url: string | null;
}

export interface PoolLinksDependencies {
  readonly provider: PoolLinkProvider;
  /** Pools never asked, then those asked before `staleBefore`, the largest first. */
  readonly due: (staleBefore: Date, limit: number) => Promise<readonly string[]>;
  /** Saves the answers as checked now; returns how many were saved. */
  readonly save: (source: string, links: readonly PoolLinkAnswer[]) => Promise<number>;
  readonly now: () => number;
}

/**
 * Deposit pages of the yield pools (ADR 0036), a batch of pools per run, one call each. A failure
 * stops the run: the answers already read are saved, then the job fails.
 */
export async function refreshPoolLinks(deps: PoolLinksDependencies): Promise<number> {
  const pools = await deps.due(new Date(deps.now() - POOL_LINK_MAX_AGE_MS), POOL_LINKS_PER_RUN);
  const answers: PoolLinkAnswer[] = [];
  let failure: Error | undefined;
  for (const poolId of pools) {
    try {
      answers.push({ poolId, url: await deps.provider.getDepositUrl(poolId) });
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      break;
    }
  }
  const saved = answers.length === 0 ? 0 : await deps.save(deps.provider.id, answers);
  if (failure !== undefined) throw failure;
  return saved;
}
