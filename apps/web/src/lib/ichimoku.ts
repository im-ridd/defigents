import type { HeldSide, IchimokuCoinView, IchimokuConditionView, IchimokuSummary } from '@defigents/api-contract';
import type { EventLook } from './bots.ts';
import { formatDateTime } from './format.ts';
import { fundingEventLook } from './funding.ts';
import { heldResult, heldTrialOf, type HeldJudge, type HeldKind } from './held-coins.ts';
import { signedPercent } from './pnl.ts';
import { count, type Trial, type TrialGuide } from './trials.ts';

/** The simulated Ichimoku on many coins of the Lab (Agents 10, ADR 0059): how it goes, and the list of the day. */

/** Results its simulation on 2024-2026 almost never had. */
export const ICHIMOKU_JUDGE: HeldJudge = { weeks: 26, leastResult: -12, worstFall: 0.25 };

export const ICHIMOKU_NAME = 'Ichimoku';
export const ICHIMOKU_GUIDE: TrialGuide = {
  what: 'Buys the coins that just started a clear rise and sells short the ones that just started a clear fall. Five conditions of the Ichimoku chart must all agree.',
  how: 'Every night, when the day ends at midnight UTC, it checks the 30 most traded coins on Hyperliquid. It opens a position only on the first day all five conditions are met, up to ten at once, with less money in the coins that move more. It closes when a day ends on the other side of the Kijun, a line that follows the price from behind: the middle of the last 26 days.',
  example:
    'With $1,000, a coin at $10 that moves $0.80 a day gets about $42, with a safety stop at $7.60: there it would lose about $10. If it climbs to $14 and the Kijun follows to $12.50, the first day that ends under $12.50 closes it, with about $10 gained.',
};

export const ichimokuHref = (id: string): string => `/agents/lab/ichimoku?id=${id}`;

/** The five conditions of a long, in plain words; a short wants the opposite of each. */
export const ICHIMOKU_CONDITIONS: readonly { readonly name: string; readonly means: string }[] = [
  { name: 'Price above the cloud', means: 'The trend is up.' },
  { name: 'Tenkan above the Kijun', means: 'The fast line, of 9 days, is above the slow one, of 26.' },
  { name: 'Chikou free', means: 'The price is above the highest it touched 26 days ago.' },
  { name: 'Rising cloud ahead', means: 'The cloud drawn 26 days into the future points up too.' },
  { name: 'Price above the Kijun', means: 'It is not already coming back.' },
];

/** What a coin misses, for each side. */
const MISSING: Readonly<Record<IchimokuConditionView, Readonly<Record<HeldSide, string>>>> = {
  cloud: { long: 'price above the cloud', short: 'price below the cloud' },
  cross: { long: 'Tenkan above the Kijun', short: 'Tenkan below the Kijun' },
  chikou: { long: 'free Chikou', short: 'free Chikou' },
  ahead: { long: 'rising cloud ahead', short: 'falling cloud ahead' },
  kijun: { long: 'price above the Kijun', short: 'price below the Kijun' },
};

/** "5 of 5". */
export const metText = ({ missing }: Pick<IchimokuCoinView, 'missing'>): string => {
  const all = ICHIMOKU_CONDITIONS.length;
  return `${String(all - missing.length)} of ${String(all)}`;
};

/** Since when a coin meets them all, or what it misses: "New today", "For 12 days", "Missing: free Chikou". */
export function coinText({ side, missing, since }: Pick<IchimokuCoinView, 'side' | 'missing' | 'since'>): string {
  if (missing.length > 0) return `Missing: ${missing.map((m) => MISSING[m][side]).join(', ')}`;
  return since === 1 ? 'New today' : `For ${count(since, 'day')}`;
}

/** Its events are told like those of the other trials, but for the review of the coins: every night here. */
export const ichimokuEventLook = (kind: string): EventLook =>
  kind === 'reviewed' ? { ...fundingEventLook(kind), label: 'Daily look' } : fundingEventLook(kind);

/** When the first positions can open, for one that has none yet: only on a new signal. */
export function firstSignals(reviewAt: string, now: number = Date.now()): string {
  const when = Date.parse(reviewAt) > now ? `on ${formatDateTime(reviewAt)}` : 'as soon as it has read the market';
  return `It looks for its first positions ${when}.`;
}

/** When the coins are looked at again; undefined once they no longer are. */
export function nextLook(
  { nextReviewAt }: Pick<IchimokuSummary, 'nextReviewAt'>,
  now: number = Date.now(),
): string | undefined {
  if (nextReviewAt === null) return undefined;
  const isDue = Date.parse(nextReviewAt) <= now;
  return isDue ? 'The coins are being looked at now.' : `Next look on ${formatDateTime(nextReviewAt)}.`;
}

function heldText({ status, long, short }: IchimokuSummary): string {
  if (status === 'stopped') return '';
  return long + short === 0 ? ', with nothing open' : `, with ${count(long, 'coin')} long and ${String(short)} short`;
}

function ichimokuSoFar(trial: IchimokuSummary, weeks: number): string {
  const { stops, crowdedOut, tradingSince } = trial;
  if (tradingSince === null) return 'It has not opened a position yet.';
  const made = `${signedPercent(heldResult(trial)) || '0%'} of the capital in ${count(weeks, 'week')}`;
  const stopped = stops === 0 ? '' : ` ${count(stops, 'position')} closed by the safety stop.`;
  const left = crowdedOut === 0 ? '' : ` ${count(crowdedOut, 'signal')} skipped, as all ten places were taken.`;
  return `${made}${heldText(trial)}.${stopped}${left}`;
}

const ICHIMOKU_KIND: HeldKind<IchimokuSummary> = {
  group: 'trading',
  name: ICHIMOKU_NAME,
  guide: ICHIMOKU_GUIDE,
  href: ichimokuHref,
  judge: ICHIMOKU_JUDGE,
  pace: 'daily candles',
  soFar: ichimokuSoFar,
  first: firstSignals,
  // Once it trades it looks at them every night: always the next step of the Lab, and never news.
  next: ({ tradingSince }) => (tradingSince === null ? 'looks for its first positions' : null),
  question: 'Does following the five conditions on many coins leave a gain, after costs?',
  decision:
    'After 26 weeks it is dropped if it lost more than 12%, and at any time if it falls more than 25% from its highest. At 13 weeks its result is compared with the simulation of the same weeks. Otherwise a test with real funds can be planned: half a year can rule it out, not prove it.',
};

/** A paper trial of Ichimoku, told like every other trial of the Lab. */
export const ichimokuOf = (trial: IchimokuSummary, now: number = Date.now()): Trial =>
  heldTrialOf(trial, ICHIMOKU_KIND, now);
