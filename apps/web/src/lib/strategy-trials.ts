import type { BotView, BtcSwingsView, OperatorStrategy, StrategyBacktestResult } from '@defigents/api-contract';
import { formatDay } from './format.ts';
import { percentFormat, percentOf, signedPercent } from './pnl.ts';
import { STAGE_LABEL, strategyKey, strategyTrialHref } from './strategies.ts';
import {
  count,
  DAY,
  DAYS_A_MONTH,
  moneyResult,
  reached,
  READY,
  roughTime,
  type Goal,
  type Trial,
  type TrialGuide,
} from './trials.ts';

/** The strategies' versions under test, told like every other trial of the Lab. */

/** Before both, a strategy's result is mostly luck. */
export const TO_JUDGE = { days: 30, trades: 10 } as const;

/** These are compared with the same strategy without their filter (Agents 12): a small gap takes many trades to show. */
const TO_COMPARE = { days: 270, trades: 100 } as const;

type Target = Readonly<Record<'days' | 'trades', number>>;

/** The strategies on trial beside one of the others, by their id, with what that one is called. */
const BESIDE: Readonly<Record<string, string>> = {
  'breakout-calm': 'Breakout, 3-day high',
  'support-resistance-calm': 'Breakout, nearest level',
};

const targetOf = ({ id }: Pick<OperatorStrategy, 'id'>): Target => (id in BESIDE ? TO_COMPARE : TO_JUDGE);

/** Whether the strategy opens only while Bitcoin is calm. */
export const needsCalm = ({ id }: Pick<OperatorStrategy, 'id'>): boolean => id in BESIDE;

/** The strategies in plain words, by their id: what they do and an example. Their own summary has the exact rules. */
const PLAIN: Readonly<Record<string, Pick<TrialGuide, 'what' | 'example'>>> = {
  'trend-following': {
    what: 'Buys when a coin starts to rise, sells short when it starts to fall, and stays until the trend turns.',
    example:
      'It buys at $100 and the price climbs to $130. When the trend turns it sells near $120: never at the top, but with most of the rise. If the price falls soon after it buys, the stop closes it with a small loss.',
  },
  breakout: {
    what: 'Buys when the price goes above its highest of the last 3 days, and sells short when it goes below its lowest.',
    example:
      'In the last 3 days BTC never went above $100,000. Now it does, with the trend up: it buys, expecting the rise to go on. Most times the price comes back and the stop takes a small loss: a few large gains have to pay for them.',
  },
  'support-resistance': {
    what: 'Buys a break too, but of a nearer level: the last one where the price turned around. It does not buy the support and sell the resistance.',
    example:
      'BTC stopped at $100,000 and turned back: that is a resistance. When it closes above it with the trend up, it buys. In the same way it sells short when a level that held the price from below gives way.',
  },
  'breakout-calm': {
    what: 'Like “Breakout, 3-day high”, but it opens only while Bitcoin is calm. In the past it lost when Bitcoin was agitated.',
    example:
      'ETH goes above its highest price of the last 3 days with the trend up. If Bitcoin has been moving less than usual in the last month it buys; if it has been moving more it does nothing.',
  },
  'support-resistance-calm': {
    what: 'Like “Breakout, nearest level”, but it opens only while Bitcoin is calm. In the past it lost when Bitcoin was agitated.',
    example:
      'SOL closes above the last price where it turned back, with the trend up. If Bitcoin has been moving less than usual in the last month it buys; if it has been moving more it does nothing.',
  },
};

const UNITS: Readonly<Record<string, string>> = { m: 'minute', h: 'hour', d: 'day' };

/** "1-hour candles", "daily candles". */
export function candlesText(timeframe: string): string {
  const [, amount, unit] = /^(\d+)([mhd])$/.exec(timeframe) ?? [];
  const word = unit === undefined ? undefined : UNITS[unit];
  if (amount === undefined || word === undefined) return `${timeframe} candles`;
  return amount === '1' && unit === 'd' ? 'daily candles' : `${amount}-${word} candles`;
}

function guideOf({ id, summary, timeframe }: OperatorStrategy): TrialGuide {
  const plain = PLAIN[id];
  return {
    what: plain?.what ?? summary,
    how: `${summary} It decides on ${candlesText(timeframe)}.`,
    example: plain?.example ?? null,
  };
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
  readonly result: number;
  readonly budget: number;
  readonly markets: readonly string[];
}

/**
 * The bots that tell how a strategy goes: the ones that trade where its signals are, when there are
 * any. The same signals on a second venue are not new evidence, and would count each trade twice.
 */
function evidence(bots: readonly BotView[]): readonly BotView[] {
  const home = bots.filter((b) => b.venue === 'hyperliquid');
  return home.length > 0 ? home : bots;
}

/** Said next to the running bots when the strategy's result leaves some of them out. */
export function evidenceNote(running: readonly BotView[]): string | undefined {
  if (evidence(running).length === running.length) return undefined;
  return 'The result above counts the ones on Hyperliquid: the others follow the same signals.';
}

/** The bots that run it now; those of another workspace of the operator only as the API sums them up. */
function runOf(strategy: OperatorStrategy, bots: readonly BotView[], now: number): Run {
  const running = botsOf(strategy, bots).filter((b) => b.status !== 'stopped');
  const live = running.some((b) => b.mode === 'live');
  const own = evidence(running.filter((b) => (b.mode === 'live') === live));
  if (own.length > 0) {
    const sum = (value: (bot: BotView) => number): number => own.reduce((total, b) => total + value(b), 0);
    return {
      live,
      active: own.length,
      days: Math.max(...own.map((b) => now - Date.parse(b.createdAt))) / DAY,
      trades: sum((b) => b.trades),
      result: sum((b) => Number(b.result ?? 0)),
      budget: sum((b) => Number(b.params.budget)),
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
    result: Number(all.result),
    budget: Number(all.budget),
    markets: [],
  };
}

/** The bots of a version, the stopped ones included. */
export const botsOf = (strategy: Pick<OperatorStrategy, 'id' | 'version'>, bots: readonly BotView[]): BotView[] =>
  bots.filter((b) => b.strategy === strategy.id && b.version === strategy.version);

const STARTED: ReadonlySet<string> = new Set(['paper', 'live', 'published']);

function resultVerdict(result: number): Trial['verdict'] {
  if (result > 0) return { label: 'In profit', tone: 'good' };
  return { label: 'Not in profit', tone: 'bad' };
}

function strategyVerdict(strategy: OperatorStrategy, run: Run, goals: readonly Goal[]): Trial['verdict'] {
  if (strategy.stage === 'retired') return { label: 'Retired', tone: 'neutral' };
  if (strategy.changed) return { label: 'Changed', tone: 'bad' };
  if (!STARTED.has(strategy.stage)) return { label: 'Not started', tone: 'neutral' };
  if (run.active === 0) return { label: 'No bot running', tone: 'warn' };
  return reached(goals) ? resultVerdict(run.result) : { label: 'Too early', tone: 'neutral' };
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
  const made = `${signedPercent(percentOf(run.result, run.budget)) || '0%'} in ${count(Math.floor(run.days), 'day')} with ${money}`;
  return `${made}, ${count(run.trades, 'trade')} closed. ${past}`;
}

function notReady({ next }: OperatorStrategy): string {
  const missing = next?.missing ?? [];
  return missing.length > 0 ? `${missing.join('. ')}.` : 'Moving it on, to start a bot in paper.';
}

const daysLeft = (run: Run, target: Target): number => Math.max(0, target.days - Math.floor(run.days));
const tradesLeft = (run: Run, target: Target): number => Math.max(0, target.trades - run.trades);

/** Days until there is enough to decide, at the pace of the backtests; null when they do not tell. */
function waitOf(strategy: OperatorStrategy, run: Run): number | null {
  const { results } = strategy;
  const target = targetOf(strategy);
  const trades = tradesLeft(run, target);
  const days = daysLeft(run, target);
  if (trades === 0) return days;
  const pace = backtestPace(results.backtests, run.markets);
  return pace === null || pace === 0 ? null : Math.max(days, (trades / pace) * DAYS_A_MONTH);
}

function strategyMissing(strategy: OperatorStrategy, run: Run, goals: readonly Goal[]): string {
  if (strategy.stage === 'retired') return 'Nothing: it was retired.';
  if (!STARTED.has(strategy.stage)) return notReady(strategy);
  if (run.active === 0) return 'A running bot: start one in paper.';
  if (reached(goals)) return 'Nothing: there is enough to decide.';
  const days = daysLeft(run, targetOf(strategy));
  const trades = tradesLeft(run, targetOf(strategy));
  const left = [
    ...(days > 0 ? [count(days, 'more day')] : []),
    ...(trades > 0 ? [count(trades, 'more closed trade')] : []),
  ].join(' and ');
  const wait = waitOf(strategy, run);
  if (trades === 0 || wait === null) return `${left}.`;
  const pace = percentFormat(1).format(backtestPace(strategy.results.backtests, run.markets) ?? 0);
  return `${left}. In the backtest it closed ${pace} a month on these markets: that takes ${roughTime(wait)}.`;
}

function strategyNeeds(strategy: OperatorStrategy, run: Run, goals: readonly Goal[]): string | null {
  if (strategy.changed) return 'Its definition changed';
  if (!STARTED.has(strategy.stage)) return null;
  if (run.active === 0) return 'Start a bot';
  return reached(goals) ? READY : null;
}

function questionOf({ id }: OperatorStrategy): string {
  const other = BESIDE[id];
  const money = 'Does it make money after costs, on prices it has never seen?';
  return other === undefined ? money : `${money} And does it do better than “${other}”, which opens at any time?`;
}

/** Whether Bitcoin is calm or agitated, since when, and what it means for the trials that ask for calm. */
export function btcSwingsLine({ state, since, ratio }: BtcSwingsView): string {
  const moves = `it moves ${percentFormat(1).format(ratio)} times its usual`;
  const effect = state === 'calm' ? 'may open' : 'open nothing until it is calm again';
  return `Bitcoin has been ${state} since ${formatDay(since)} (${moves}): the “calm BTC only” trials ${effect}.`;
}

/** A strategy's version under test, from its stage, its backtests and the bots that run it now. */
export function strategyTrial(strategy: OperatorStrategy, bots: readonly BotView[], now: number = Date.now()): Trial {
  const run = runOf(strategy, bots, now);
  const target = targetOf(strategy);
  const goals: Goal[] = [
    { label: 'days', done: Math.min(Math.floor(run.days), target.days), of: target.days },
    { label: 'trades', done: Math.min(run.trades, target.trades), of: target.trades },
  ];
  const running = run.active > 0;
  const needsYou = strategyNeeds(strategy, run, goals);
  const wait = running && needsYou === null ? waitOf(strategy, run) : null;
  return {
    key: strategyKey(strategy),
    href: strategyTrialHref(strategy),
    group: 'trading',
    name: strategy.name,
    guide: guideOf(strategy),
    setup: [
      running && run.live ? 'Live' : STAGE_LABEL[strategy.stage],
      running ? run.markets.join(', ') : '',
      candlesText(strategy.timeframe),
    ]
      .filter(Boolean)
      .join(' · '),
    realFunds: running && run.live,
    verdict: strategyVerdict(strategy, run, goals),
    // With nothing traded there is no result, not a result of zero.
    result: running && (run.trades > 0 || run.result !== 0) ? moneyResult(run.result, run.budget) : null,
    goals: running ? goals : [],
    needsYou,
    answerAt: wait === null ? null : now + wait * DAY,
    next: null,
    question: questionOf(strategy),
    soFar: strategySoFar(strategy, run),
    missing: strategyMissing(strategy, run, goals),
    decision: strategy.paperOnly
      ? 'It is retired, or rewritten as a new version. This one never uses real funds.'
      : 'It goes on to a small test with real funds, is rewritten as a new version, or is retired.',
    finished: strategy.stage === 'retired',
  };
}
