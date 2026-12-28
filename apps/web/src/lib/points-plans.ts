import type {
  OperatorPointsPlansResponse,
  PointsPlanLook,
  PointsPlanSummary,
  StartPointsPlanBody,
  TradingGoal,
} from '@defigents/api-contract';
import { formatPrice, formatUsd } from './format.ts';
import { venueName } from './market.ts';
import { count, DAY, READY, roughTime, type Goal, type Trial, type TrialGuide } from './trials.ts';

/** The simulated points plans of the Lab (Agents 6, ADR 0047): the form that starts one, and how it goes. */

/** Rounds with all their pairs before the cost of the volume can be judged. */
const FULL_ROUNDS = 3;
/** Below this part of a round's volume, what is missing is only prices that moved, not a pair. */
const BEHIND_FROM = 0.1;
/** USDC the form allows for each campaign, to begin with. */
const FIRST_COST = 15;

/** What is written in the form. */
export interface PlanDraft {
  readonly campaigns: readonly string[];
  readonly opposites: readonly string[];
  readonly volume: string;
  readonly everyDays: string;
  readonly until: string;
  readonly maxCost: string;
}

/** What the form starts from: the campaigns without a plan, against any venue, every week until the end of next month. */
export function planDraft(
  { campaigns, opposites, plans }: OperatorPointsPlansResponse,
  now: number = Date.now(),
): PlanDraft {
  const open = plans.filter((p) => p.status !== 'stopped').flatMap((p) => p.campaigns.map((c) => c.venue));
  const idsOf = (venues: typeof campaigns): string[] => venues.map((v) => v.id);
  const free = idsOf(campaigns).filter((id) => !open.includes(id));
  const chosen = free.length > 0 ? free : idsOf(campaigns);
  const today = new Date(now);
  // Day 0 of a month is the last one of the month before.
  const until = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0));
  return {
    campaigns: chosen,
    opposites: idsOf(opposites),
    volume: '2000',
    everyDays: '7',
    until: until.toISOString().slice(0, 10),
    maxCost: String(FIRST_COST * chosen.length),
  };
}

/** A campaign counts from its figure up, and a plan makes a little less than it is asked: coins are rounded down. */
const ABOVE_THE_FIGURE = 1.1;

/** The form filled in from the trading task of a campaign's card (Agents 6-2). */
export function goalDraft(
  data: OperatorPointsPlansResponse,
  { volumeUsd, everyDays, until, askedBy }: TradingGoal,
  campaign: string,
  now: number = Date.now(),
): PlanDraft {
  const usual = planDraft(data, now);
  const ahead = until !== null && Date.parse(until) + DAY > now;
  return {
    ...usual,
    campaigns: [campaign],
    volume: askedBy === 'campaign' ? String(Math.round(Number(volumeUsd) * ABOVE_THE_FIGURE)) : volumeUsd,
    everyDays: String(everyDays),
    until: ahead ? until : usual.until,
    maxCost: String(FIRST_COST),
  };
}

export function planBody(draft: PlanDraft): StartPointsPlanBody {
  const { campaigns, opposites, volume, everyDays, until, maxCost } = draft;
  return {
    campaigns: [...campaigns],
    opposites: [...opposites],
    volume: volume.trim(),
    everyDays: Number(everyDays),
    until,
    maxCost: maxCost.trim(),
  };
}

export interface PlanEstimate {
  readonly rounds: number;
  /** USD on each campaign's venue over the whole plan. */
  readonly volume: number;
  /** USD of fees for all of it where they are the lowest, the only part of the cost known in advance. */
  readonly fees: number;
  /** USDC it can put to work at once. */
  readonly money: number;
}

/** What the form comes to; null while it does not make a plan. */
export function planEstimate(
  { campaigns, opposites, volume, everyDays, until }: PlanDraft,
  data: Pick<OperatorPointsPlansResponse, 'campaigns' | 'opposites' | 'shortestHold' | 'money'>,
  now: number = Date.now(),
): PlanEstimate | null {
  const period = (Date.parse(until) + DAY - now) / (Number(everyDays) * DAY);
  const rounds = Math.max(1, Math.ceil(period - data.shortestHold));
  const total = rounds * Number(volume);
  const venues = campaigns.length === 0 ? 0 : campaigns.length + opposites.length;
  if (venues < 2 || period < data.shortestHold || !Number.isFinite(total) || total <= 0) return null;
  const feesOf = (offered: typeof data.campaigns, chosen: readonly string[]): number[] =>
    offered.filter((v) => chosen.includes(v.id)).map((v) => Number(v.takerFee));
  // Every dollar on a campaign's venue has another one against it: on another campaign's, when there are two.
  const other = campaigns.length > 1 ? 0 : Math.min(...feesOf(data.opposites, opposites));
  const fees = feesOf(data.campaigns, campaigns).reduce((sum, fee) => sum + fee, other);
  return { rounds, volume: total, fees: total * fees, money: Number(volume) * campaigns.length * data.money };
}

export const pointsPlanHref = (id: string): string => `/agents/lab/points?id=${id}`;

type Campaign = PointsPlanSummary['campaigns'][number];

/** USD traded on the venues of the campaigns, all together. */
const madeBy = ({ campaigns }: Pick<PointsPlanSummary, 'campaigns'>): number =>
  campaigns.reduce((sum, { done }) => sum + Number(done), 0);

const inWords = new Intl.ListFormat('en-US');
const namesOf = (venues: readonly string[]): string => inWords.format(venues.map(venueName));

/** USD of volume the rounds so far asked for and did not get: no later round makes up for it. */
function volumeMissed({ due, volume }: PointsPlanSummary, { done }: Campaign): number {
  const behind = Number(due) - Number(done);
  return Number(done) > 0 && behind > Number(volume) * BEHIND_FROM ? behind : 0;
}

/** What is left of the volume the whole plan asks for a campaign, and what was missed on the way. */
export function volumeLeft(plan: PointsPlanSummary, campaign: Campaign): string {
  const missing = Math.max(0, Number(plan.total) - Number(campaign.done));
  const short = (usd: number): string => formatUsd(String(usd), true);
  const total = `of ${formatPrice(plan.total)}`;
  if (plan.status === 'stopped') return missing === 0 ? total : `${total}, ${short(missing)} not made`;
  const missed = volumeMissed(plan, campaign);
  const toGo = `${total}, ${short(missing - missed)} to go`;
  return missed === 0 ? toGo : `${toGo} and ${short(missed)} missed`;
}

/** Whether the rounds that passed had all their pairs. */
export function roundsShort({ past }: Pick<PointsPlanSummary, 'past'>): string {
  return past.partial === 0 ? 'no round short of pairs' : `${count(past.partial, 'round')} short of pairs`;
}

/** What 1,000 USD of volume cost, negative when the plan is ahead; null without volume. */
export function costPerThousand(plan: Pick<PointsPlanSummary, 'spent' | 'campaigns'>): number | null {
  const volume = madeBy(plan);
  return volume === 0 ? null : (Number(plan.spent) / volume) * 1000;
}

/** What a pair would cost until the next round. */
export function pairCost({ cost }: Pick<PointsPlanLook['pairs'][number], 'cost'>): string {
  if (cost === null) return 'Too few orders';
  const amount = formatUsd(String(Math.abs(Number(cost))));
  return Number(cost) > 0 ? `Costs ${amount}` : `Earns ${amount}`;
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
  if (madeBy(plan) === 0) return { label: 'Waiting', tone: 'warn' };
  return done >= of ? { label: 'Ready to judge', tone: 'good' } : { label: 'Too early', tone: 'neutral' };
}

/** "$3,000.00 of $12,000 traded on Pacifica", or what each campaign has out of the same amount. */
function volumeMade({ campaigns, total }: PointsPlanSummary): string {
  const [first] = campaigns;
  if (campaigns.length === 1 && first !== undefined) {
    return `${formatUsd(first.done)} of ${formatPrice(total)} traded on ${venueName(first.venue)}`;
  }
  const each = campaigns.map(({ venue, done }) => `${formatUsd(done)} on ${venueName(venue)}`);
  return `${inWords.format(each)}, of ${formatPrice(total)} each`;
}

function planSoFar(plan: PointsPlanSummary): string {
  const { maxCost, round, rounds, open, past } = plan;
  if (madeBy(plan) === 0) return 'It has not opened a pair yet.';
  const spent = Number(plan.spent);
  const cost =
    spent > 0
      ? `for ${formatUsd(plan.spent)} of the ${formatPrice(maxCost)} allowed`
      : `and it is ${formatUsd(String(-spent))} ahead`;
  const held = plan.status === 'stopped' ? '' : `, with ${count(open, 'pair')} open`;
  const skipped = past.skipped === 0 ? '' : ` ${count(past.skipped, 'round')} skipped.`;
  return `${volumeMade(plan)}, ${cost}. ` + `Round ${String(round)} of ${String(rounds)}${held}.${skipped}`;
}

function planMissing(plan: PointsPlanSummary, { done, of }: Goal): string {
  if (plan.status !== 'running' || plan.ending !== null) return OVER[plan.ending ?? 'stopped'].missing;
  const left = of - done;
  if (left <= 0) return 'Nothing: there is enough to decide.';
  const wait = `${count(left, 'more full round')}, ${roughTime(left * plan.everyDays)}.`;
  if (madeBy(plan) > 0) return wait;
  return `${wait} A pair opens once 72 hours of its funding are known on both exchanges.`;
}

function planResult(plan: PointsPlanSummary): Trial['result'] {
  if (madeBy(plan) === 0) return null;
  const spent = Number(plan.spent);
  const amount = formatUsd(String(Math.abs(spent)));
  if (spent <= 0) return { kind: 'cost', value: -spent, text: `+${amount}`, note: 'ahead so far' };
  return { kind: 'cost', value: -spent, text: `−${amount}`, note: `spent of ${formatPrice(plan.maxCost)} at most` };
}

/** Where the opposite positions go. */
function against({ campaigns, opposites }: PointsPlanSummary): string {
  if (opposites.length === 0) return 'against each other';
  return campaigns.length + opposites.length === 2 ? `against ${namesOf(opposites)}` : 'against the cheapest exchange';
}

const PLAN_HOW =
  'At every round it opens the cheapest pairs it finds, long a coin on one exchange and short the same amount on another: three positions for each campaign. Then it closes the ones of the round before. What costs too much is left out, even if some volume goes missing.';
const PLAN_EXAMPLE =
  'For $2,000 of volume on an exchange it opens three pairs of about $333 a side. Opening them makes $1,000 of volume there, closing them at the next round makes the other $1,000. The two sides cancel the price: what is spent is fees, more or less the funding.';

function guideOf({ volume, everyDays, campaigns }: PointsPlanSummary): TrialGuide {
  const each = campaigns.length > 1 ? ' on each exchange' : '';
  return {
    what: `Trades ${formatPrice(volume)}${each} every ${count(everyDays, 'day')} for its points, as cheaply as it can: opposite positions cancel the price.`,
    how: PLAN_HOW,
    example: PLAN_EXAMPLE,
  };
}

/** When the last round it needs is over: a round counts once the next one starts. */
function answerOf({ nextRoundAt, everyDays }: PointsPlanSummary, { done, of }: Goal): number | null {
  return nextRoundAt === null ? null : Date.parse(nextRoundAt) + (of - done - 1) * everyDays * DAY;
}

/** A paper points plan, told like every other trial of the Lab. */
export function pointsPlanOf(plan: PointsPlanSummary): Trial {
  // The last round ends with the plan: it is never one of those that passed.
  const of = Math.min(FULL_ROUNDS, Math.max(1, plan.rounds - 1));
  const goal: Goal = { label: 'full rounds', done: Math.min(plan.past.full, of), of };
  const each = plan.campaigns.length > 1 ? ' on each' : '';
  const running = plan.status === 'running' && !isClosing(plan);
  const ready = running && goal.done >= goal.of;
  const { nextRoundAt } = plan;
  return {
    key: plan.id,
    href: pointsPlanHref(plan.id),
    group: 'points',
    name: `Points on ${namesOf(plan.campaigns.map((c) => c.venue))}`,
    guide: guideOf(plan),
    setup: `Paper · ${formatPrice(plan.volume)}${each} every ${count(plan.everyDays, 'day')}, ${against(plan)}`,
    verdict: planVerdict(plan, goal),
    realFunds: false,
    result: planResult(plan),
    goals: running ? [goal] : [],
    needsYou: ready ? READY : null,
    answerAt: running && !ready ? answerOf(plan, goal) : null,
    next: running && nextRoundAt !== null ? { at: Date.parse(nextRoundAt), what: 'starts its next round' } : null,
    question: 'What does volume for a points campaign really cost, and can it be made at every round?',
    soFar: planSoFar(plan),
    missing: planMissing(plan, goal),
    decision: 'The same with real funds, only if the points are worth that cost.',
    finished: plan.status === 'stopped',
  };
}
