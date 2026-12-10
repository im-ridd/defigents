import type { AirdropDeadline, AirdropFactsView, TaskRepeat } from '@defigents/api-contract';
import { knownSince } from '@defigents/core';
import type { FactsRow } from './airdrop-repository.ts';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The UTC day of an instant, `2026-12-09`: daily tasks restart at midnight UTC, as most campaigns do. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * Whether a task counts as done now: a one-off task once done stays done; a daily one only on the
 * UTC day it was done; a weekly one for seven days.
 */
export function isTaskDone(repeat: TaskRepeat, doneAt: Date | undefined, now: Date): boolean {
  if (doneAt === undefined) return false;
  switch (repeat) {
    case 'once':
      return true;
    case 'daily':
      return utcDay(doneAt) === utcDay(now);
    case 'weekly':
      return now.getTime() - doneAt.getTime() < WEEK_MS;
  }
}

/** Deadlines earliest first. */
export function sortedDeadlines(deadlines: readonly AirdropDeadline[]): AirdropDeadline[] {
  return deadlines.toSorted((a, b) => a.date.localeCompare(b.date) || a.what.localeCompare(b.what));
}

/** The first deadline from today (UTC) on, if any. */
export function nextDeadline(deadlines: readonly AirdropDeadline[], now: Date): AirdropDeadline | null {
  const today = utcDay(now);
  return sortedDeadlines(deadlines).find((d) => d.date >= today) ?? null;
}

export interface TaskRef {
  readonly id: string;
  readonly repeat: TaskRepeat;
}

/**
 * The tasks done after a save: the tasks checked now, each with the instant it was done. One still
 * counted as done keeps its instant (a daily task checked again today is not done twice); any
 * other checked task is done now. Ids of tasks the card no longer has are dropped.
 */
export function mergeTasksDone(
  tasks: readonly TaskRef[],
  previous: Readonly<Record<string, string>>,
  checked: readonly string[],
  now: Date,
): Record<string, string> {
  const wanted = new Set(checked);
  const done: Record<string, string> = {};
  for (const task of tasks) {
    if (!wanted.has(task.id)) continue;
    const before = previous[task.id];
    const kept = before !== undefined && isTaskDone(task.repeat, new Date(before), now);
    done[task.id] = kept ? before : now.toISOString();
  }
  return done;
}

/** How many of the tasks count as done now. */
export function countDone(tasks: readonly TaskRef[], done: Readonly<Record<string, string>>, now: Date): number {
  return tasks.filter((t) => {
    const at = done[t.id];
    return isTaskDone(t.repeat, at === undefined ? undefined : new Date(at), now);
  }).length;
}

export interface Sortable {
  readonly nextDeadline: AirdropDeadline | null;
  readonly updatedAt: Date;
}

/** Cards with an upcoming deadline first (earliest first), then the most recently updated. */
export function byUrgency(a: Sortable, b: Sortable): number {
  if (a.nextDeadline && b.nextDeadline) {
    return a.nextDeadline.date.localeCompare(b.nextDeadline.date) || b.updatedAt.getTime() - a.updatedAt.getTime();
  }
  if (a.nextDeadline) return -1;
  if (b.nextDeadline) return 1;
  return b.updatedAt.getTime() - a.updatedAt.getTime();
}

/** Ids among those given that are in the set, in their order, once each. */
export function keptIds(ids: readonly string[], known: ReadonlySet<string>): string[] {
  return [...new Set(ids)].filter((id) => known.has(id));
}

const DEFILLAMA_PAGE = 'https://defillama.com/protocol/';
const COINGECKO_PAGE = 'https://www.coingecko.com/en/coins/';

/** The facts of a card's project as the page shows them. */
export function factsView(row: FactsRow): AirdropFactsView {
  const slug = row.defillamaSlug;
  const defillama =
    slug === null
      ? null
      : {
          slug,
          name: row.defillamaName ?? slug,
          url: `${DEFILLAMA_PAGE}${slug}`,
          matchedBy: row.matchedBy === 'card' ? ('card' as const) : ('name' as const),
        };
  const since = knownSince({ firstTvlAt: row.firstTvlAt, raises: row.raises.map((r) => ({ at: new Date(r.at) })) });
  const id = row.coingeckoId;
  return {
    defillama,
    tvlUsd: row.tvlUsd,
    tvlChange30d: row.tvlChange30d,
    since: since?.toISOString() ?? null,
    raises: row.raises.map(({ at, ...raise }) => ({ date: new Date(at).toISOString(), ...raise })),
    hacks: row.hacks.map(({ at, ...hack }) => ({ date: new Date(at).toISOString(), ...hack })),
    token:
      id === null
        ? null
        : {
            coingeckoId: id,
            symbol: row.tokenSymbol,
            priceUsd: row.tokenPriceUsd,
            marketCapUsd: row.marketCapUsd,
            url: `${COINGECKO_PAGE}${id}`,
          },
    checkedAt: row.checkedAt.toISOString(),
  };
}
