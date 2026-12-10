import type { AirdropCandidateSummary, CandidateState } from '@defigents/api-contract';

/**
 * The radar (Fase 2 A8c, ADR 0038): the projects the channel names as opportunities, without a card.
 * Only recent ones are worth a look (the user's rule of 2026-12-10): an airdrop the channel stopped
 * talking about, or first named months ago, is mostly farmed out.
 */

export const CANDIDATE_STATE_LABELS: Readonly<Record<CandidateState, string>> = {
  new: 'New',
  analyze: 'To analyze',
  watch: 'Watching',
  ignored: 'Ignored',
  card: 'Card written',
};

export const CANDIDATE_STATE_TONE: Readonly<Record<CandidateState, 'good' | 'warn' | 'bad' | 'neutral'>> = {
  new: 'good',
  analyze: 'warn',
  watch: 'neutral',
  ignored: 'neutral',
  card: 'good',
};

/** The decisions the operator takes on a candidate; `card` comes with the card written from it. */
export const CANDIDATE_DECISIONS: readonly Exclude<CandidateState, 'card'>[] = ['analyze', 'watch', 'ignored', 'new'];

/** A new candidate the channel has not named for this long drops out of the list. */
export const RECENT_DAYS = 30;
/** A candidate first named this long ago has likely been farmed by many already. */
export const OLD_DAYS = 90;

const DAY_MS = 86_400_000;

const daysSince = (iso: string, now: Date): number => (now.getTime() - Date.parse(iso)) / DAY_MS;

/** Whether the channel first named it long ago: likely farmed by many already. */
export const namedLongAgo = (candidate: AirdropCandidateSummary, now: Date): boolean =>
  daysSince(candidate.firstPostedAt, now) > OLD_DAYS;

export interface RadarSections {
  /** Marked to analyze: the next cards to write, whatever their age. */
  readonly analyze: AirdropCandidateSummary[];
  /** New and named in the last RECENT_DAYS, those first named recently first. */
  readonly fresh: AirdropCandidateSummary[];
  /** Kept an eye on, those with posts since the decision first. */
  readonly watch: AirdropCandidateSummary[];
  /** New but quiet for a while, ignored, or already a card: out of the way. */
  readonly rest: AirdropCandidateSummary[];
}

const byLastPost = (a: AirdropCandidateSummary, b: AirdropCandidateSummary): number =>
  b.lastPostedAt.localeCompare(a.lastPostedAt);

/**
 * The radar's lists. Among the new ones, those first named recently come first: a project the
 * channel just discovered beats one it keeps mentioning for months.
 */
export function radarSections(candidates: readonly AirdropCandidateSummary[], now: Date): RadarSections {
  const sections: RadarSections = { analyze: [], fresh: [], watch: [], rest: [] };
  for (const candidate of candidates) {
    if (candidate.state === 'analyze') sections.analyze.push(candidate);
    else if (candidate.state === 'watch') sections.watch.push(candidate);
    else if (candidate.state === 'new' && daysSince(candidate.lastPostedAt, now) <= RECENT_DAYS) {
      sections.fresh.push(candidate);
    } else sections.rest.push(candidate);
  }
  sections.analyze.sort(byLastPost);
  sections.fresh.sort((a, b) => Number(namedLongAgo(a, now)) - Number(namedLongAgo(b, now)) || byLastPost(a, b));
  sections.watch.sort((a, b) => Number(b.newPosts > 0) - Number(a.newPosts > 0) || byLastPost(a, b));
  sections.rest.sort(byLastPost);
  return sections;
}

/** How many candidates wait for the operator: new and recent ones, and those with posts since watched. */
export function waitingCount(candidates: readonly AirdropCandidateSummary[], now: Date): number {
  const { fresh, watch } = radarSections(candidates, now);
  return fresh.length + watch.filter((candidate) => candidate.newPosts > 0).length;
}

/** A candidate opened. */
export const candidateHref = (id: string): string => `/airdrops/candidate?id=${id}`;
