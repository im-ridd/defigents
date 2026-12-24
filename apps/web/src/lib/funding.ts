import type { FundingObjective, FundingTrialSummary } from '@defigents/api-contract';
import type { EventLook } from './bots.ts';

/** The simulated funding bots of the Lab (Agents 5-1, ADR 0045). */

const DAY = 86_400_000;
/** Before this many days a yearly figure would only be noise. */
const YEARLY_FROM_DAYS = 3;

export const OBJECTIVES: Readonly<Record<FundingObjective, { label: string; note: string }>> = {
  income: {
    label: 'Income',
    note: 'Opens only the pairs that pay at least 10% a year after costs.',
  },
  points: {
    label: 'Points',
    note: 'One side at least on a venue with a points program, at no expected loss after costs.',
  },
};

/** The venues to start from: the ones that paid the most in the study, or the ones with points and a deep one. */
export const SUGGESTED_VENUES: Readonly<Record<FundingObjective, readonly string[]>> = {
  income: ['hyperliquid', 'pacifica', 'extended', 'lighter'],
  points: ['hyperliquid', 'pacifica', 'extended', 'aster'],
};

type Money = Pick<FundingTrialSummary, 'result' | 'capital' | 'createdAt' | 'steppedAt'>;

/** Days the trial has run. */
export function trialDays({ createdAt, steppedAt }: Pick<Money, 'createdAt' | 'steppedAt'>): number {
  return steppedAt === null ? 0 : Math.max(0, (Date.parse(steppedAt) - Date.parse(createdAt)) / DAY);
}

/** The result as a yearly percentage of the capital, not compounded; null in the first days. */
export function yearlyResult(trial: Money): number | null {
  const days = trialDays(trial);
  if (days < YEARLY_FROM_DAYS) return null;
  return (Number(trial.result) / Number(trial.capital)) * (365 / days) * 100;
}

/** What 100,000 USD of volume on the venues with points cost, negative when the trial earned; null without volume. */
export function pointsCost({
  result,
  pointsVolume,
}: Pick<FundingTrialSummary, 'result' | 'pointsVolume'>): number | null {
  const volume = Number(pointsVolume);
  return volume === 0 ? null : (-Number(result) / volume) * 100_000;
}

const LOOKS: Readonly<Record<string, EventLook>> = {
  started: { label: 'Started', tone: 'good' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  opened: { label: 'Opened', tone: 'good' },
  closed: { label: 'Closed', tone: 'neutral' },
  reviewed: { label: 'Weekly ranking', tone: 'good' },
  transfer: { label: 'Moved margin', tone: 'warn' },
  skipped: { label: 'Left out', tone: 'neutral' },
  error: { label: 'Problem', tone: 'bad' },
};

export const fundingEventLook = (kind: string): EventLook => LOOKS[kind] ?? { label: kind, tone: 'neutral' };
