import type { PaperTrialAlert } from '@defigents/core';
import {
  fundingTrialConfig,
  raiseOperatorAlert,
  saveFundingStep,
  type AlertOnce,
  type Database,
  type FundingTrialStep,
} from '@defigents/db';
import { COIN_BASKET, POINTS_PLAN } from '@defigents/strategies';
import { z } from 'zod';

/** What a step of a trial of the Lab tells on Telegram (ADR 0055): one message, however much it traded. */

const DAY_S = 86_400;
/** Shorter than a day, for what is said at the same hour every day. */
const ALMOST_A_DAY_S = 20 * 3600;
/** The rest is on the page of the trial. */
const MOST_LINES = 8;

/** Only what is worth a message, the most important first; moves of margin and starts are on the page. */
const TOLD_KINDS = ['stopped', 'reviewed', 'opened', 'closed', 'error', 'skipped'] as const;
const TRADED: ReadonlySet<string> = new Set(['stopped', 'reviewed', 'opened', 'closed']);

const trialConfig = z.object({ kind: z.string().optional(), objective: z.string().optional() });

/** The name the Lab shows, from what the configuration says. */
export function trialName(config: unknown): string {
  const { kind, objective } = trialConfig.parse(config);
  if (kind === COIN_BASKET) return 'Crowded coins';
  if (kind === POINTS_PLAN) return 'Airdrop points';
  return objective === 'points' ? 'Same coin, for points' : 'Same coin, two exchanges';
}

/** What the events of a step say, or null when none is worth a message. */
export function trialNews(trial: string, events: FundingTrialStep['events']): PaperTrialAlert | null {
  const lines = TOLD_KINDS.flatMap((kind) => events.filter((e) => e.kind === kind)).map((e) => e.message);
  if (lines.length === 0) return null;
  const more = Math.max(0, lines.length - MOST_LINES);
  return { kind: 'paper.trial', data: { trial, lines: lines.slice(0, MOST_LINES), more } };
}

/** Saves a step and tells the platform's account of it, both or neither; false when the trial stopped meanwhile. */
export function saveAndTellStep(db: Database, id: string, step: FundingTrialStep): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await saveFundingStep(tx, id, step))) return false;
    const alert = trialNews(trialName(await fundingTrialConfig(tx, id)), step.events);
    if (alert !== null) await raiseOperatorAlert(tx, alert, onceFor(id, step));
    return true;
  });
}

/** A step that traded nothing says why it could not, which the next ones often repeat: once a day is enough. */
function onceFor(id: string, { at, events }: FundingTrialStep): AlertOnce {
  const hasTraded = events.some(({ kind }) => TRADED.has(kind));
  return hasTraded
    ? { dedupKey: `trial:${id}:${at.toISOString()}`, cooldownSeconds: DAY_S }
    : { dedupKey: `trial-idle:${id}`, cooldownSeconds: ALMOST_A_DAY_S };
}
