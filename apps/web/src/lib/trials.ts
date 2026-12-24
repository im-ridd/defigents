import type {
  BotView,
  FundingTrialSummary,
  OperatorFundingOrdersResponse,
  OperatorStrategy,
  StrategyBacktestResult,
} from '@defigents/api-contract';
import type { EventLook } from './bots.ts';
import { pointsCost, trialDays, yearlyResult } from './funding.ts';
import { formatAmount, formatUsd } from './format.ts';
import { percentFormat, percentOf, signedPercent } from './pnl.ts';
import { runPercent, STAGE_LABEL, strategyKey, strategyTrialHref } from './strategies.ts';

/**
 * The trials of the Lab, all told in the same way: what is being checked, how it goes, what is
 * missing and when it can be decided. Every figure is for display: nothing here moves a stage.
 */

const DAY = 86_400_000;
const DAYS_A_MONTH = 30.44;

/** Before both, a strategy's result is mostly luck. */
export const TO_JUDGE = { days: 30, trades: 10 } as const;
/** How long a funding trial runs before the go or no-go of ADR 0045. */
export const FUNDING_DAYS = 28;
/** The best a plain USDC deposit paid when the trials began (2026-12-23), in percent a year. */
export const DEPOSIT_YEARLY = 5.2;
/** Pairs tried with limit orders before their share means something: about a week of them. */
export const ORDER_PAIRS = 2000;

/** One of the things that are missing to decide. */
export interface Goal {
  readonly label: string;
  readonly done: number;
  readonly of: number;
}

export interface Trial {
  readonly key: string;
  readonly href: string;
  readonly name: string;
  /** Where it runs: "Paper · BTC". */
  readonly setup: string;
  readonly verdict: Pick<EventLook, 'label' | 'tone'>;
  /** In percent of the money it uses, unless `figure` says it in another way; null before there is one. */
  readonly result: number | null;
  readonly figure?: string;
  /** What the result is measured on: "so far", "a year". */
  readonly resultNote: string;
  readonly goals: readonly Goal[];
  readonly question: string;
  readonly soFar: string;
  readonly missing: string;
  readonly decision: string;
  /** It is over: listed apart. */
  readonly finished: boolean;
}

export const count = (value: number, word: string): string => `${String(value)} ${word}${value === 1 ? '' : 's'}`;

const whole = (value: number): string => percentFormat(0).format(value);

const goalText = ({ label, done, of }: Goal): string => `${whole(done)} of ${whole(of)} ${label}`;

/** "3 of 30 days · 0 of 10 trades". */
export const progressText = (goals: readonly Goal[]): string => goals.map(goalText).join(' · ');

/** How far the goal that is furthest behind is, from 0 to 1. */
export const progressShare = (goals: readonly Goal[]): number => Math.min(1, ...goals.map(({ done, of }) => done / of));

const reached = (goals: readonly Goal[]): boolean => goals.every(({ done, of }) => done >= of);

/** "about 3 weeks", "about 7 months". */
export function roughTime(days: number): string {
  if (days < 14) return `about ${count(Math.max(1, Math.round(days)), 'day')}`;
  if (days < 60) return `about ${count(Math.round(days / 7), 'week')}`;
  return `about ${count(Math.round(days / DAYS_A_MONTH), 'month')}`;
}

/** Trades a month on these markets together, as in their backtests; null without one. */
export function backtestPace(runs: readonly StrategyBacktestResult[], markets: readonly string[]): number | null {
  const paces = runs
    .filter((r) => markets.includes(r.market))
    .map((r) => (r.trades * DAYS_A_MONTH * DAY) / Math.max(DAY, Date.parse(r.periodTo) - Date.parse(r.verifyFrom)));
  return paces.length === 0 ? null : paces.reduce((sum, p) => sum + p, 0);
}

interface Run {
  readonly live: boolean;
  readonly active: number;
  readonly days: number;
  readonly trades: number;
  readonly percent: number | null;
  readonly markets: readonly string[];
}

/** The bots that run it now; those of another workspace of the operator only as the API sums them up. */
function runOf(strategy: OperatorStrategy, bots: readonly BotView[], now: number): Run {
  const running = botsOf(strategy, bots).filter((b) => b.status !== 'stopped');
  const live = running.some((b) => b.mode === 'live');
  const own = running.filter((b) => (b.mode === 'live') === live);
  if (own.length > 0) {
    const sum = (value: (bot: BotView) => number): number => own.reduce((total, b) => total + value(b), 0);
    return {
      live,
      active: own.length,
      days: Math.max(...own.map((b) => now - Date.parse(b.createdAt))) / DAY,
      trades: sum((b) => b.trades),
      percent: percentOf(
        sum((b) => Number(b.result ?? 0)),
        sum((b) => Number(b.params.budget)),
      ),
      markets: [...new Set(own.map((b) => b.params.market))].toSorted((a, b) => a.localeCompare(b, 'en')),
    };
  }
  const { paper, live: real } = strategy.results;
  const all = real.active > 0 ? real : paper;
  return {
    live: all === real,
    active: all.active,
    days: all.days,
    trades: all.trades,
    percent: runPercent(all),
    markets: [],
  };
}

/** The bots of a version, the stopped ones included. */
export const botsOf = (strategy: Pick<OperatorStrategy, 'id' | 'version'>, bots: readonly BotView[]): BotView[] =>
  bots.filter((b) => b.strategy === strategy.id && b.version === strategy.version);

const STARTED: ReadonlySet<string> = new Set(['paper', 'live', 'published']);

function resultVerdict(percent: number | null): Trial['verdict'] {
  if ((percent ?? 0) > 0) return { label: 'In profit', tone: 'good' };
  return { label: 'Not in profit', tone: 'bad' };
}

function strategyVerdict(strategy: OperatorStrategy, run: Run, goals: readonly Goal[]): Trial['verdict'] {
  if (strategy.stage === 'retired') return { label: 'Retired', tone: 'neutral' };
  if (strategy.changed) return { label: 'Changed', tone: 'bad' };
  if (!STARTED.has(strategy.stage)) return { label: 'Not started', tone: 'neutral' };
  if (run.active === 0) return { label: 'No bot running', tone: 'warn' };
  return reached(goals) ? resultVerdict(run.percent) : { label: 'Too early', tone: 'neutral' };
}

function backtestText(runs: readonly StrategyBacktestResult[]): string {
  if (runs.length === 0) return 'No backtest completed yet.';
  const each = runs.map((r) => `${signedPercent(r.totalReturn * 100, 0) || '0%'} on ${r.market}`);
  return `On past prices it made ${each.join(', ')}.`;
}

function strategySoFar(strategy: OperatorStrategy, run: Run): string {
  const past = backtestText(strategy.results.backtests);
  if (run.active === 0) return past;
  const money = run.live ? 'real funds' : 'simulated money';
  const made = `${signedPercent(run.percent) || '0%'} in ${count(Math.floor(run.days), 'day')} with ${money}`;
  return `${made}, ${count(run.trades, 'trade')} closed. ${past}`;
}

function notReady({ next }: OperatorStrategy): string {
  const missing = next?.missing ?? [];
  return missing.length > 0 ? `${missing.join('. ')}.` : 'Moving it on, to start a bot in paper.';
}

function strategyMissing(strategy: OperatorStrategy, run: Run, goals: readonly Goal[]): string {
  if (strategy.stage === 'retired') return 'Nothing: it was retired.';
  if (!STARTED.has(strategy.stage)) return notReady(strategy);
  if (run.active === 0) return 'A running bot: start one in paper.';
  if (reached(goals)) return 'Nothing: there is enough to decide.';
  const days = Math.max(0, TO_JUDGE.days - Math.floor(run.days));
  const trades = Math.max(0, TO_JUDGE.trades - run.trades);
  const left = [
    ...(days > 0 ? [count(days, 'more day')] : []),
    ...(trades > 0 ? [count(trades, 'more closed trade')] : []),
  ].join(' and ');
  const pace = backtestPace(strategy.results.backtests, run.markets);
  if (trades === 0 || pace === null || pace === 0) return `${left}.`;
  const wait = roughTime(Math.max(days, (trades / pace) * DAYS_A_MONTH));
  return `${left}. In the backtest it closed ${percentFormat(1).format(pace)} a month on these markets: that takes ${wait}.`;
}

/** A strategy's version under test, from its stage, its backtests and the bots that run it now. */
export function strategyTrial(strategy: OperatorStrategy, bots: readonly BotView[], now: number = Date.now()): Trial {
  const run = runOf(strategy, bots, now);
  const goals: Goal[] = [
    { label: 'days', done: Math.min(Math.floor(run.days), TO_JUDGE.days), of: TO_JUDGE.days },
    { label: 'trades', done: Math.min(run.trades, TO_JUDGE.trades), of: TO_JUDGE.trades },
  ];
  const running = run.active > 0;
  return {
    key: strategyKey(strategy),
    href: strategyTrialHref(strategy),
    name: strategy.name,
    setup: [running && run.live ? 'Live' : STAGE_LABEL[strategy.stage], ...(running ? [run.markets.join(', ')] : [])]
      .filter(Boolean)
      .join(' · '),
    verdict: strategyVerdict(strategy, run, goals),
    result: running ? run.percent : null,
    resultNote: 'so far',
    goals: running ? goals : [],
    question: `Does it make money after costs, on prices it has never seen?`,
    soFar: strategySoFar(strategy, run),
    missing: strategyMissing(strategy, run, goals),
    decision: strategy.paperOnly
      ? 'It is retired, or rewritten as a new version. This one never uses real funds.'
      : 'It goes on to a small test with real funds, is rewritten as a new version, or is retired.',
    finished: strategy.stage === 'retired',
  };
}

/** The list of the trials: a tab of Agents, for the operator only. */
export const LAB_HREF = '/agents?tab=lab';

export const fundingTrialHref = (id: string): string => `/agents/lab/funding?id=${id}`;

const FUNDING_NAME = { income: 'Funding for income', points: 'Funding for points' } as const;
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
export function fundingTrialOf(trial: FundingTrialSummary): Trial {
  const days = Math.floor(trialDays(trial));
  const yearly = yearlyResult(trial);
  const started = trial.open + trial.closed > 0;
  return {
    key: trial.id,
    href: fundingTrialHref(trial.id),
    name: FUNDING_NAME[trial.objective],
    setup: `Paper · ${formatAmount(trial.capital)} USDC on ${count(trial.venues.length, 'exchange')}`,
    verdict: fundingVerdict(trial, yearly, days >= FUNDING_DAYS),
    result: started ? percentOf(Number(trial.result), Number(trial.capital)) : null,
    resultNote: 'so far',
    goals: [{ label: 'days', done: Math.min(days, FUNDING_DAYS), of: FUNDING_DAYS }],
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

/** Limit orders against market orders on the pairs of the funding trials. */
export function ordersTrial({ summary }: OperatorFundingOrdersResponse): Trial {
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
    name: 'Funding with limit orders',
    setup: 'Simulated every half hour',
    verdict: enough ? judged : { label: 'Too early', tone: 'neutral' },
    result: gain,
    resultNote: 'a year more',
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
