import type { BasketCoinView, CoinBasketSummary } from '@defigents/api-contract';
import { formatAmount, formatDateTime, formatUsd } from './format.ts';
import { percentOf, signedPercent } from './pnl.ts';
import { percent } from './ratios.ts';
import { count, roughTime, type Goal, type Trial } from './trials.ts';

/** The simulated baskets of coins of the Lab (Agents 7, ADR 0048): how one goes, and when it can be judged. */

const WEEK = 7 * 86_400_000;
const WEEKS_A_YEAR = 365 / 7;

/** How long it runs, and what it is given up for: results its simulation on 2020-2026 almost never had. */
export const BASKET_JUDGE = { weeks: 26, leastResult: -12, worstFall: 0.2 } as const;
/** What 1,000 USD of orders cost in that simulation, fees and prices of the order books together. */
export const SIMULATED_COST = 0.85;

export const coinBasketHref = (id: string): string => `/agents/lab/coins?id=${id}`;

export const basketCosts = ({ fees, crossing }: Pick<CoinBasketSummary, 'fees' | 'crossing'>): number =>
  Number(fees) + Number(crossing);

/** What 1,000 USD of its orders cost; null before the first one. */
export function basketCostPerThousand(basket: Pick<CoinBasketSummary, 'fees' | 'crossing' | 'traded'>): number | null {
  const traded = Number(basket.traded);
  return traded === 0 ? null : (basketCosts(basket) / traded) * 1000;
}

/** A week of funding, as the yearly rate it would come to. */
export const yearlyFunding = ({ funding }: Pick<BasketCoinView, 'funding'>): number => Number(funding) * WEEKS_A_YEAR;

/** Whole weeks since its first orders. */
function weeksOf({ tradingSince, steppedAt }: CoinBasketSummary): number {
  if (tradingSince === null || steppedAt === null) return 0;
  return Math.max(0, Math.floor((Date.parse(steppedAt) - Date.parse(tradingSince)) / WEEK));
}

const resultOf = ({ result, capital }: CoinBasketSummary): number => percentOf(Number(result), Number(capital)) ?? 0;

const fellTooMuch = ({ deepest }: CoinBasketSummary): boolean => deepest > BASKET_JUDGE.worstFall;

/** Why it is given up at the end of its weeks; null when nothing rules it out. */
function ruledOut(basket: CoinBasketSummary): string | null {
  if (resultOf(basket) < BASKET_JUDGE.leastResult) return `It lost more than ${String(-BASKET_JUDGE.leastResult)}%.`;
  return Number(basket.funding) < basketCosts(basket) ? 'The funding did not pay the costs.' : null;
}

function basketVerdict(basket: CoinBasketSummary, weeks: number): Trial['verdict'] {
  if (basket.status === 'stopped') return { label: 'Stopped', tone: 'neutral' };
  if (basket.status === 'stopping') return { label: 'Stopping', tone: 'warn' };
  if (basket.tradingSince === null) return { label: 'Waiting', tone: 'warn' };
  if (fellTooMuch(basket)) return { label: 'Fell too much', tone: 'bad' };
  if (weeks < BASKET_JUDGE.weeks) return { label: 'Too early', tone: 'neutral' };
  return ruledOut(basket) === null ? { label: 'Not ruled out', tone: 'good' } : { label: 'Ruled out', tone: 'bad' };
}

/** What the funding left once the costs are paid. */
function fundingText(basket: CoinBasketSummary): string {
  const left = Number(basket.funding) - basketCosts(basket);
  const amount = formatUsd(String(Math.abs(left)));
  return left < 0 ? `The funding is ${amount} short of the costs.` : `The funding paid the costs and left ${amount}.`;
}

function basketSoFar(basket: CoinBasketSummary, weeks: number): string {
  const { long, short, stops, passed } = basket;
  const left = passed === 0 ? '' : ` ${count(passed, 'Monday')} with too few coins to choose from.`;
  if (basket.tradingSince === null) return `It has not opened a position yet.${left}`;
  const made = `${signedPercent(resultOf(basket)) || '0%'} of the capital in ${count(weeks, 'week')}`;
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

function basketMissing(basket: CoinBasketSummary, { done, of }: Goal): string {
  if (basket.status !== 'running') return 'Nothing: it was stopped.';
  if (fellTooMuch(basket))
    return `Nothing: it fell ${percent(basket.deepest)} from its highest, and 20% was the limit.`;
  if (done >= of) return `Nothing: there is enough to decide. ${ruledOut(basket) ?? ''}`.trim();
  const wait = `${count(of - done, 'more week')}, ${roughTime((of - done) * 7)}.`;
  const { tradingSince, nextReviewAt } = basket;
  return tradingSince === null && nextReviewAt !== null ? `${wait} ${firstOrders(nextReviewAt)}` : wait;
}

/** A paper basket of coins, told like every other trial of the Lab. */
export function coinBasketOf(basket: CoinBasketSummary): Trial {
  const weeks = weeksOf(basket);
  const goal: Goal = { label: 'weeks', done: Math.min(weeks, BASKET_JUDGE.weeks), of: BASKET_JUDGE.weeks };
  return {
    key: basket.id,
    href: coinBasketHref(basket.id),
    name: 'Funding between coins',
    setup: `Paper · ${formatAmount(basket.capital)} USDC on Hyperliquid`,
    verdict: basketVerdict(basket, weeks),
    result: basket.tradingSince === null ? null : resultOf(basket),
    resultNote: 'so far',
    goals: [goal],
    question: 'Do the coins with the lowest funding do better than the ones with the highest, after costs?',
    soFar: basketSoFar(basket, weeks),
    missing: basketMissing(basket, goal),
    decision:
      'It is dropped if it lost more than 12%, or if the funding did not pay the costs. Otherwise a small test with real funds: half a year can rule it out, not prove it.',
    finished: basket.status === 'stopped',
  };
}
