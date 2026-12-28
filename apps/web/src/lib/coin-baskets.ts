import type { BasketCoinView, CoinBasketSummary } from '@defigents/api-contract';
import { formatDateTime, formatUsd } from './format.ts';
import { heldCosts, heldResult, heldTrialOf, type HeldJudge, type HeldKind } from './held-coins.ts';
import { signedPercent } from './pnl.ts';
import { count, type Trial, type TrialGuide } from './trials.ts';

/** The simulated baskets of coins of the Lab (Agents 7, ADR 0048): how one goes, and when it can be judged. */

const WEEKS_A_YEAR = 365 / 7;

/** Results its simulation on 2020-2026 almost never had. */
export const BASKET_JUDGE: HeldJudge = { weeks: 26, leastResult: -12, worstFall: 0.2 };

export const BASKET_NAME = 'Crowded coins';
export const BASKET_GUIDE: TrialGuide = {
  what: 'Sells short the coins most crowded with buyers and buys the least crowded ones. It changes them every Monday.',
  how: 'Every Monday it ranks the most traded coins by the funding of the week, which is what buyers paid to keep their positions. It buys the third that paid the least and sells short the third that paid the most, for the same money: it earns the funding of the crowded coins, and gains when they do worse than the others.',
  example:
    'With $1,000, $400 is split among the coins bought and $400 among the ones sold short. If every price falls 10%, one side loses about $40 and the other makes about $40. What stays is the funding, and how the two groups of coins did against each other.',
};

export const coinBasketHref = (id: string): string => `/agents/lab/coins?id=${id}`;

/** A week of funding, as the yearly rate it would come to. */
export const yearlyFunding = ({ funding }: Pick<BasketCoinView, 'funding'>): number => Number(funding) * WEEKS_A_YEAR;

/** What the funding left once the costs are paid. */
function fundingText(basket: CoinBasketSummary): string {
  const left = Number(basket.funding) - heldCosts(basket);
  const amount = formatUsd(String(Math.abs(left)));
  return left < 0 ? `The funding is ${amount} short of the costs.` : `The funding paid the costs and left ${amount}.`;
}

function basketSoFar(basket: CoinBasketSummary, weeks: number): string {
  const { long, short, stops, passed } = basket;
  const left = passed === 0 ? '' : ` ${count(passed, 'Monday')} with too few coins to choose from.`;
  if (basket.tradingSince === null) return `It has not opened a position yet.${left}`;
  const made = `${signedPercent(heldResult(basket)) || '0%'} of the capital in ${count(weeks, 'week')}`;
  const held = basket.status === 'stopped' ? '' : `, with ${count(long, 'coin')} long and ${String(short)} short`;
  const stopped = stops === 0 ? '' : ` ${count(stops, 'position')} closed by the 50% stop.`;
  return `${made}${held}. ${fundingText(basket)}${stopped}${left}`;
}

/** When the first positions open, for one that has none yet. */
export function firstOrders(reviewAt: string, now: number = Date.now()): string {
  return Date.parse(reviewAt) > now
    ? `The first positions open on ${formatDateTime(reviewAt)}.`
    : 'The first positions open as soon as it has read the market.';
}

/** When the coins held change; undefined once they no longer do. */
export function nextRanking(
  { nextReviewAt }: Pick<CoinBasketSummary, 'nextReviewAt'>,
  now: number = Date.now(),
): string | undefined {
  if (nextReviewAt === null) return undefined;
  const isDue = Date.parse(nextReviewAt) <= now;
  return isDue ? 'The coins are being ranked again now.' : `Ranked again on ${formatDateTime(nextReviewAt)}.`;
}

const BASKET_KIND: HeldKind<CoinBasketSummary> = {
  group: 'funding',
  name: BASKET_NAME,
  guide: BASKET_GUIDE,
  href: coinBasketHref,
  judge: BASKET_JUDGE,
  pace: 'ranked every Monday',
  soFar: basketSoFar,
  first: firstOrders,
  next: ({ tradingSince }) => (tradingSince === null ? 'opens its first positions' : 'changes its coins'),
  ruledOut: (basket) => (Number(basket.funding) < heldCosts(basket) ? 'The funding did not pay the costs.' : null),
  question: 'Do the coins with the lowest funding do better than the ones with the highest, after costs?',
  decision:
    'It is dropped if it lost more than 12%, or if the funding did not pay the costs. Otherwise a small test with real funds: half a year can rule it out, not prove it.',
};

/** A paper basket of coins, told like every other trial of the Lab. */
export const coinBasketOf = (basket: CoinBasketSummary, now: number = Date.now()): Trial =>
  heldTrialOf(basket, BASKET_KIND, now);
