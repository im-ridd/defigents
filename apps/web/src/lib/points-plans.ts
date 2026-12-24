import type {
  OperatorPointsPlansResponse,
  PointsPlanLook,
  PointsPlanSummary,
  StartPointsPlanBody,
} from '@defigents/api-contract';
import { formatPrice, formatUsd } from './format.ts';
import { venueName } from './market.ts';
import { count, roughTime, type Goal, type Trial } from './trials.ts';

/** The simulated points plans of the Lab (Agents 6-1, ADR 0047): the form that starts one, and how it goes. */

const DAY = 86_400_000;
/** Rounds with all their pairs before the cost of the volume can be judged. */
const FULL_ROUNDS = 3;
/** Below this part of a round's volume, what is missing is only prices that moved, not a pair. */
const BEHIND_FROM = 0.1;

/** What is written in the form. */
export interface PlanDraft {
  readonly campaign: string;
  readonly opposite: string;
  readonly volume: string;
  readonly everyDays: string;
  readonly until: string;
  readonly maxCost: string;
}

/** What the form starts from: a campaign without a plan, every week until the end of next month. */
export function planDraft(
  { campaigns, opposites, plans }: OperatorPointsPlansResponse,
  now: number = Date.now(),
): PlanDraft {
  const taken = new Set(plans.filter((p) => p.status !== 'stopped').map((p) => p.campaign));
  const campaign = campaigns.find((c) => !taken.has(c.id)) ?? campaigns[0];
  const today = new Date(now);
  // Day 0 of a month is the last one of the month before.
  const until = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0));
  return {
    campaign: campaign?.id ?? '',
    opposite: opposites[0]?.id ?? '',
    volume: '2000',
    everyDays: '7',
    until: until.toISOString().slice(0, 10),
    maxCost: '15',
  };
}

export function planBody({ volume, everyDays, maxCost, ...chosen }: PlanDraft): StartPointsPlanBody {
  return { ...chosen, volume: volume.trim(), everyDays: Number(everyDays), maxCost: maxCost.trim() };
}

export interface PlanEstimate {
  readonly rounds: number;
  /** USD on the campaign's venue over the whole plan. */
  readonly volume: number;
  /** USD of fees for all of it, the only part of the cost known in advance. */
  readonly fees: number;
}

/** What the form comes to; null while it does not make a plan. */
export function planEstimate(
  { campaign, opposite, volume, everyDays, until }: PlanDraft,
  { campaigns, opposites, shortestHold }: Pick<OperatorPointsPlansResponse, 'campaigns' | 'opposites' | 'shortestHold'>,
  now: number = Date.now(),
): PlanEstimate | null {
  const period = (Date.parse(until) + DAY - now) / (Number(everyDays) * DAY);
  const rounds = Math.max(1, Math.ceil(period - shortestHold));
  const total = rounds * Number(volume);
  if (period < shortestHold || !Number.isFinite(total) || total <= 0) return null;
  const feeOf = (venues: typeof campaigns, id: string): number =>
    Number(venues.find((v) => v.id === id)?.takerFee ?? 0);
  // Every dollar on the campaign's venue has another one against it.
  return { rounds, volume: total, fees: total * (feeOf(campaigns, campaign) + feeOf(opposites, opposite)) };
}

export const pointsPlanHref = (id: string): string => `/agents/lab/points?id=${id}`;

/** USD of volume the rounds so far asked for and did not get: no later round makes up for it. */
function volumeMissed({ due, done, volume }: PointsPlanSummary): number {
  const behind = Number(due) - Number(done);
  return Number(done) > 0 && behind > Number(volume) * BEHIND_FROM ? behind : 0;
}

/** What is left of the volume asked by the whole plan, and what was missed on the way. */
export function volumeLeft(plan: PointsPlanSummary): string {
  const missing = Math.max(0, Number(plan.total) - Number(plan.done));
  const short = (usd: number): string => formatUsd(String(usd), true);
  const total = `of ${formatPrice(plan.total)}`;
  if (plan.status === 'stopped') return missing === 0 ? total : `${total}, ${short(missing)} not made`;
  const missed = volumeMissed(plan);
  const toGo = `${total}, ${short(missing - missed)} to go`;
  return missed === 0 ? toGo : `${toGo} and ${short(missed)} missed`;
}

/** Whether the rounds that passed had all their pairs. */
export function roundsShort({ past }: Pick<PointsPlanSummary, 'past'>): string {
  return past.partial === 0 ? 'no round short of pairs' : `${count(past.partial, 'round')} short of pairs`;
}

/** What 1,000 USD of volume cost, negative when the plan is ahead; null without volume. */
export function costPerThousand({ spent, done }: Pick<PointsPlanSummary, 'spent' | 'done'>): number | null {
  const volume = Number(done);
  return volume === 0 ? null : (Number(spent) / volume) * 1000;
}

/** What a pair would cost until the next round, against what was allowed. */
export function lookedPair(
  { cost }: PointsPlanLook['pairs'][number],
  { allowed }: Pick<PointsPlanLook, 'allowed'>,
): { readonly text: string; readonly fits: boolean } {
  if (cost === null) return { text: 'Too few orders', fits: false };
  const amount = formatUsd(String(Math.abs(Number(cost))));
  return { text: Number(cost) > 0 ? `Costs ${amount}` : `Earns ${amount}`, fits: Number(cost) <= Number(allowed) };
}

const isClosing = ({ status, ending }: PointsPlanSummary): boolean => status === 'stopping' || ending !== null;

const OVER = {
  stopped: { verdict: { label: 'Stopped', tone: 'neutral' }, missing: 'Nothing: it was stopped.' },
  budget: { verdict: { label: 'Maximum reached', tone: 'bad' }, missing: 'Nothing: it reached its maximum cost.' },
  ended: { verdict: { label: 'Finished', tone: 'good' }, missing: 'Nothing: its last day passed.' },
} as const;

function planVerdict(plan: PointsPlanSummary, { done, of }: Goal): Trial['verdict'] {
  if (plan.status === 'stopped') return OVER[plan.ending ?? 'stopped'].verdict;
  if (isClosing(plan)) return { label: 'Stopping', tone: 'warn' };
  if (Number(plan.done) === 0) return { label: 'Waiting', tone: 'warn' };
  return done >= of ? { label: 'Ready to judge', tone: 'good' } : { label: 'Too early', tone: 'neutral' };
}

function planSoFar(plan: PointsPlanSummary): string {
  const { campaign, done, total, maxCost, round, rounds, open, past } = plan;
  if (Number(done) === 0) return 'It has not opened a pair yet.';
  const spent = Number(plan.spent);
  const cost =
    spent > 0
      ? `for ${formatUsd(plan.spent)} of the ${formatPrice(maxCost)} allowed`
      : `and it is ${formatUsd(String(-spent))} ahead`;
  const held = plan.status === 'stopped' ? '' : `, with ${count(open, 'pair')} open`;
  const skipped = past.skipped === 0 ? '' : ` ${count(past.skipped, 'round')} skipped.`;
  return (
    `${formatUsd(done)} of ${formatPrice(total)} traded on ${venueName(campaign)}, ${cost}. ` +
    `Round ${String(round)} of ${String(rounds)}${held}.${skipped}`
  );
}

function planMissing(plan: PointsPlanSummary, { done, of }: Goal): string {
  if (plan.status !== 'running' || plan.ending !== null) return OVER[plan.ending ?? 'stopped'].missing;
  const left = of - done;
  if (left <= 0) return 'Nothing: there is enough to decide.';
  const wait = `${count(left, 'more full round')}, ${roughTime(left * plan.everyDays)}.`;
  if (Number(plan.done) > 0) return wait;
  return `${wait} A pair opens once 72 hours of its funding are known on both exchanges.`;
}

function planFigure(plan: PointsPlanSummary): Pick<Trial, 'result' | 'figure' | 'resultNote'> {
  if (Number(plan.done) === 0) return { result: null, resultNote: '' };
  const spent = Number(plan.spent);
  const amount = formatUsd(String(Math.abs(spent)));
  if (spent <= 0) return { result: -spent, figure: `+${amount}`, resultNote: 'ahead so far' };
  return { result: -spent, figure: `−${amount}`, resultNote: `of ${formatPrice(plan.maxCost)} at most` };
}

/** A paper points plan, told like every other trial of the Lab. */
export function pointsPlanOf(plan: PointsPlanSummary): Trial {
  // The last round ends with the plan: it is never one of those that passed.
  const of = Math.min(FULL_ROUNDS, Math.max(1, plan.rounds - 1));
  const goal: Goal = { label: 'full rounds', done: Math.min(plan.past.full, of), of };
  return {
    key: plan.id,
    href: pointsPlanHref(plan.id),
    name: `Points on ${venueName(plan.campaign)}`,
    setup: `Paper · ${formatPrice(plan.volume)} every ${count(plan.everyDays, 'day')}, against ${venueName(plan.opposite)}`,
    verdict: planVerdict(plan, goal),
    ...planFigure(plan),
    goals: [goal],
    question: 'What does volume for a points campaign really cost, and can it be made at every round?',
    soFar: planSoFar(plan),
    missing: planMissing(plan, goal),
    decision: 'The same with real funds, only if the points are worth that cost.',
    finished: plan.status === 'stopped',
  };
}
