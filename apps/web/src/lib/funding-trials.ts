import type { FundingTrialSummary, OperatorFundingOrdersResponse } from '@defigents/api-contract';
import { formatAmount, formatUsd } from './format.ts';
import { pointsCost, trialDays, yearlyResult } from './funding.ts';
import { percentFormat, percentOf, signedPercent } from './pnl.ts';
import { count, DAY, moneyResult, READY, whole, type Trial, type TrialGuide } from './trials.ts';

/** The trials of the funding between exchanges (ADR 0045) and their limit orders, told like every other of the Lab. */

/** How long a funding trial runs before the go or no-go of ADR 0045. */
export const FUNDING_DAYS = 28;
/** The best a plain USDC deposit paid when the trials began (2026-12-23), in percent a year. */
export const DEPOSIT_YEARLY = 5.2;
/** Pairs tried with limit orders before their share means something: about a week of them. */
export const ORDER_PAIRS = 2000;
const ORDER_DAYS = 7;

export const fundingTrialHref = (id: string): string => `/agents/lab/funding?id=${id}`;

export const FUNDING_NAME = { income: 'Same coin, two exchanges', points: 'Same coin, for points' } as const;
export const FUNDING_GUIDE: Readonly<Record<FundingTrialSummary['objective'], TrialGuide>> = {
  income: {
    what: 'Buys a coin on one exchange and sells it short on another. The price cancels out, and the difference in funding stays.',
    how: 'Traders who bet on a rise usually pay the ones who bet on a fall: that is the funding, and every exchange has its own. This one sells a coin short where buyers pay the most, and buys the same amount where they pay the least. It opens only the pairs that should pay at least 10% a year after costs.',
    example:
      '$200 of a coin bought on one exchange and $200 sold short on another. If its price falls 10%, one side loses $20 and the other makes $20. If the funding received is 15% a year more than the funding paid, the pair makes about $30 a year, less the fees.',
  },
  points: {
    what: 'Opposite positions on two exchanges, at least one of them with airdrop points, that should cost about nothing.',
    how: 'It opens a pair only when the funding should pay for the fees, so that the volume and the positions that earn points cost about nothing. What they really cost is what the trial measures.',
    example:
      '$500 of a coin bought on Pacifica and $500 sold short on Hyperliquid, then both closed: that is $1,000 of volume for the points on Pacifica. The fees take about $0.85. If the funding brings back $0.80, that volume cost $0.05.',
  },
};
const FUNDING_QUESTION = {
  income: `Does the difference in funding between exchanges pay more than a USDC deposit, up to ${String(DEPOSIT_YEARLY)}% a year?`,
  points: 'How much does it cost to trade and hold positions where points are given?',
} as const;

function fundingVerdict(trial: FundingTrialSummary, yearly: number | null, over: boolean): Trial['verdict'] {
  if (trial.status === 'stopped') return { label: 'Stopped', tone: 'neutral' };
  if (trial.status === 'stopping') return { label: 'Stopping', tone: 'warn' };
  if (trial.open + trial.closed === 0) return { label: 'Waiting', tone: 'warn' };
  if (!over) return { label: 'Too early', tone: 'neutral' };
  if (trial.objective === 'points') return { label: 'Ready to judge', tone: 'good' };
  return (yearly ?? 0) > DEPOSIT_YEARLY
    ? { label: 'Beats a deposit', tone: 'good' }
    : { label: 'Below a deposit', tone: 'bad' };
}

function fundingSoFar(trial: FundingTrialSummary, yearly: number | null): string {
  if (trial.open + trial.closed === 0) return 'It has not opened a pair yet.';
  const made = signedPercent(percentOf(Number(trial.result), Number(trial.capital))) || '0%';
  const pace = yearly === null ? '' : `, ${signedPercent(yearly) || '0%'} a year at this pace`;
  const pairs = `${count(trial.open, 'pair')} open and ${String(trial.closed)} closed`;
  const cost = trial.objective === 'points' ? pointsCost(trial) : null;
  if (cost === null) return `${made} of the capital${pace}, with ${pairs}.`;
  const each = `${formatUsd(String(Math.abs(cost)))} ${cost > 0 ? 'spent' : 'earned'} for every $100,000 traded`;
  return `${made} of the capital${pace}, with ${pairs}. ${each} on the exchanges with points.`;
}

function fundingMissing(trial: FundingTrialSummary, left: number): string {
  if (trial.status !== 'running') return 'Nothing: it was stopped.';
  const wait = left > 0 ? `${count(left, 'more day')}.` : 'Nothing: there is enough to decide.';
  if (trial.open + trial.closed > 0) return wait;
  return `${wait} A pair opens once it is worth its costs; an exchange joins after 72 hours of its funding are known.`;
}

/** A paper trial of the funding between venues. */
export function fundingTrialOf(trial: FundingTrialSummary, now: number = Date.now()): Trial {
  const days = Math.floor(trialDays(trial));
  const yearly = yearlyResult(trial);
  const started = trial.open + trial.closed > 0;
  const running = trial.status === 'running';
  const over = days >= FUNDING_DAYS;
  const kind = trial.objective === 'points' ? 'cost' : 'gain';
  return {
    key: trial.id,
    href: fundingTrialHref(trial.id),
    group: trial.objective === 'points' ? 'points' : 'funding',
    name: FUNDING_NAME[trial.objective],
    guide: FUNDING_GUIDE[trial.objective],
    setup: `Paper · ${formatAmount(trial.capital)} USDC on ${count(trial.venues.length, 'exchange')} · pairs chosen once a day`,
    realFunds: false,
    verdict: fundingVerdict(trial, yearly, over),
    result: started ? moneyResult(Number(trial.result), Number(trial.capital), kind) : null,
    goals: running ? [{ label: 'days', done: Math.min(days, FUNDING_DAYS), of: FUNDING_DAYS }] : [],
    needsYou: running && over ? READY : null,
    answerAt: running && !over ? now + (FUNDING_DAYS - trialDays(trial)) * DAY : null,
    next: null,
    question: FUNDING_QUESTION[trial.objective],
    soFar: fundingSoFar(trial, yearly),
    missing: fundingMissing(trial, Math.max(0, FUNDING_DAYS - days)),
    decision:
      trial.objective === 'income'
        ? 'Real funds on one exchange, only if it clearly beats the deposit.'
        : 'Real funds on one exchange, only if the points are worth that cost.',
    finished: trial.status === 'stopped',
  };
}

function ordersSoFar(summary: OperatorFundingOrdersResponse['summary']): string {
  if (summary === null) return 'The first pairs are being tried.';
  const { probes, both, yearlyGain } = summary;
  const effect = `${yearlyGain > 0 ? 'added' : 'cost'} ${percentFormat(2).format(Math.abs(yearlyGain * 100))}%`;
  return `Both sides filled in ${whole((both / probes) * 100)}% of ${whole(probes)} pairs. Limit orders would have ${effect} a year.`;
}

/** How the limit orders are tried, with the rules the API gives. */
function ordersGuide({ notional, waitMinutes, hedgeMinutes }: OperatorFundingOrdersResponse): TrialGuide {
  return {
    what: 'Checks if the pairs of the “Same coin” trials would cost less by waiting in the order book instead of trading at once.',
    how: `The funding trials trade at the market, which is quick and costs more. Every half hour their pairs are also tried with limit orders of ${formatAmount(notional)} USDC a side at the best price, for up to ${String(waitMinutes)} minutes; once one side fills, the other has ${String(hedgeMinutes)} more. The exchanges’ real trades tell what fills.`,
    example:
      'A pair of $1,000 a side, with fees of 0.04% on both, costs $0.80 at the market. Orders that wait often pay less or nothing, but the price can move away before both sides are filled.',
  };
}

/** Limit orders against market orders on the pairs of the funding trials. */
export function ordersTrial(orders: OperatorFundingOrdersResponse, now: number = Date.now()): Trial {
  const { summary } = orders;
  const pairs = summary?.probes ?? 0;
  const enough = pairs >= ORDER_PAIRS;
  const gain = summary === null ? null : summary.yearlyGain * 100;
  const worth = (gain ?? 0) > 0;
  const judged = worth
    ? ({ label: 'Worth it', tone: 'good' } as const)
    : ({ label: 'Not worth it', tone: 'bad' } as const);
  return {
    key: 'orders',
    href: '/agents/lab/orders',
    group: 'funding',
    name: 'Same coin, limit orders',
    guide: ordersGuide(orders),
    setup: 'Simulated every half hour',
    verdict: enough ? judged : { label: 'Too early', tone: 'neutral' },
    realFunds: false,
    result:
      gain === null
        ? null
        : { kind: 'comparison', value: gain, text: signedPercent(gain) || '0%', note: 'a year, if used' },
    needsYou: enough ? READY : null,
    answerAt: enough ? null : now + (1 - pairs / ORDER_PAIRS) * ORDER_DAYS * DAY,
    next: null,
    goals: [{ label: 'pairs', done: Math.min(pairs, ORDER_PAIRS), of: ORDER_PAIRS }],
    question: 'Would limit orders fill on both exchanges, and would they cost less than market orders?',
    soFar: ordersSoFar(summary),
    missing: enough
      ? 'Nothing: there is enough to decide.'
      : `${whole(ORDER_PAIRS - pairs)} more pairs, about a week of them in all.`,
    decision: 'The funding trials move to limit orders, or stay at the market.',
    finished: false,
  };
}
