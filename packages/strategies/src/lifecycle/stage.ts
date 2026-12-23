import { strategyDefinitionSchema, type StrategyDefinition } from '../definition/schema.ts';

/**
 * The life of a strategy's version (ADR 0044, Agents 4-8): written, backtested, run on the
 * operator's wallets in paper and then live, published to every workspace, retired. The operator
 * moves it one stage at a time; it never goes back, a correction is a new version.
 */
export const STRATEGY_STAGES = ['draft', 'backtest', 'paper', 'live', 'published', 'retired'] as const;
export type StrategyStage = (typeof STRATEGY_STAGES)[number];

export type RunMode = 'paper' | 'live';

/** How long a bot of the operator runs in a mode before the next stage opens. */
export const MIN_RUN_DAYS = 7;

/** The bots of the operator with a version, in one mode. */
export interface RunEvidence {
  /** Days of its longest-running bot. */
  readonly days: number;
  /** Positions closed by all of them. */
  readonly trades: number;
}

/** What is known of a version when the operator wants to move it on. */
export interface StageEvidence {
  readonly paperOnly: boolean;
  /** The definition in the repository is no longer the one tried since the paper stage. */
  readonly changed: boolean;
  readonly markets: readonly string[];
  /** The markets with a completed backtest of this definition. */
  readonly backtested: readonly string[];
  readonly paper: RunEvidence;
  readonly live: RunEvidence;
}

export interface StageStep {
  readonly to: StrategyStage;
  /** What is still to do before it, in words; empty when the step is open. */
  readonly missing: readonly string[];
  /** What the operator should know before taking it; it does not stop the step. */
  readonly warnings: readonly string[];
}

export const CHANGED_TEXT =
  'Its definition changed after it went to paper, so its results are of another strategy: restore it and write a new version';

const PAPER_ONLY_TEXT = 'It is paper only: write a new version without the flag to go on';

function missingDays(mode: RunMode, days: number): string[] {
  if (days >= MIN_RUN_DAYS) return [];
  return [`One of your ${mode} bots must run for ${String(MIN_RUN_DAYS)} days (${String(Math.floor(days))} so far)`];
}

function toPaper({ markets, backtested }: StageEvidence): StageStep {
  const left = markets.filter((m) => !backtested.includes(m));
  return {
    to: 'paper',
    missing: left.length === 0 ? [] : [`A completed backtest on ${left.join(', ')}`],
    warnings: [],
  };
}

function toLive({ paperOnly, paper }: StageEvidence): StageStep {
  if (paperOnly) return { to: 'live', missing: [PAPER_ONLY_TEXT], warnings: [] };
  return {
    to: 'live',
    missing: missingDays('paper', paper.days),
    warnings: paper.trades === 0 ? ['No paper bot has closed a trade yet'] : [],
  };
}

function toPublished({ paperOnly, live }: StageEvidence): StageStep {
  const noTrade = live.trades === 0 ? ['A live bot must close at least one trade'] : [];
  return {
    to: 'published',
    missing: [...(paperOnly ? [PAPER_ONLY_TEXT] : []), ...missingDays('live', live.days), ...noTrade],
    warnings: [],
  };
}

/** The stage after this one with what it asks; null when there is none (published, retired). */
export function nextStep(stage: StrategyStage, evidence: StageEvidence): StageStep | null {
  switch (stage) {
    case 'draft':
      return { to: 'backtest', missing: [], warnings: [] };
    case 'backtest':
      return toPaper(evidence);
    case 'paper':
      return withUnchanged(toLive(evidence), evidence);
    case 'live':
      return withUnchanged(toPublished(evidence), evidence);
    case 'published':
    case 'retired':
      return null;
  }
}

function withUnchanged(step: StageStep, { changed }: StageEvidence): StageStep {
  return changed ? { ...step, missing: [CHANGED_TEXT, ...step.missing] } : step;
}

/** Where a new bot would run: which version, whose workspace. */
export interface StartContext {
  readonly stage: StrategyStage;
  readonly paperOnly: boolean;
  readonly changed: boolean;
  /** The workspace belongs to the platform's operator. */
  readonly operator: boolean;
}

/** Why a new bot of this version may not start in a mode, in words; null when it may. */
export function startRefusal(context: StartContext, mode: RunMode): string | null {
  const { stage, paperOnly, changed, operator } = context;
  if (stage === 'retired') return 'This version of the strategy was retired: no new bot can start with it';
  if (stage !== 'published' && !operator) {
    return "This strategy is not published yet: it runs only on the platform's own wallets";
  }
  if (stage === 'draft' || stage === 'backtest')
    return 'This strategy is still being backtested: move it to paper first';
  if (changed) return CHANGED_TEXT;
  if (mode === 'paper') return null;
  if (paperOnly) return 'This strategy runs only in paper: its results do not justify real money yet';
  return stage === 'paper' ? 'This strategy is still in paper: move it to live first' : null;
}

/** The modes a new bot of this version may start in. */
export function startModes(context: StartContext): RunMode[] {
  return (['paper', 'live'] as const).filter((mode) => startRefusal(context, mode) === null);
}

function sameJson(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = new Map(Object.entries(b).filter(([, value]) => value !== undefined));
  return left.length === right.size && left.every(([key, value]) => right.has(key) && sameJson(value, right.get(key)));
}

/**
 * Whether a definition saved as JSON is still the one in the repository. Both are read through the
 * schema, so a field added later with a default does not count as a change.
 */
export function sameDefinition(saved: unknown, current: StrategyDefinition): boolean {
  const parsed = strategyDefinitionSchema.safeParse(saved);
  return parsed.success && sameJson(parsed.data, current);
}
