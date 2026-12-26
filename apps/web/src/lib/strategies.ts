import type {
  AccountVenueSlug,
  BacktestStrategy,
  BotMode,
  BotView,
  OperatorStrategy,
  StrategyRunResult,
  StrategyStage,
} from '@defigents/api-contract';
import { percentFormat, percentOf } from './pnl.ts';
import { venueSlug } from './venues.ts';

/** What the Lab says of a strategy's version: its stage, what comes next, how its bots did. */

export const STAGE_LABEL: Readonly<Record<StrategyStage, string>> = {
  draft: 'Draft',
  backtest: 'Backtest',
  paper: 'Paper',
  live: 'Live',
  published: 'Published',
  retired: 'Retired',
};

/** A strategy and its version, as a choice in a form. */
export const strategyKey = (s: Pick<BacktestStrategy, 'id' | 'version'>): string => `${s.id}@${String(s.version)}`;

/** What each stage lets start, in a few words. */
export const STAGE_NOTE: Readonly<Record<StrategyStage, string>> = {
  draft: 'Being written: only backtests.',
  backtest: 'Under backtest: no bots yet.',
  paper: 'You may run it in paper.',
  live: 'You may run it in paper and live.',
  published: 'Every workspace may run it.',
  retired: 'No new bot can start with it.',
};

const TRACK = ['draft', 'backtest', 'paper', 'live', 'published'] as const;

export interface TrackStep {
  readonly stage: StrategyStage;
  /** `closed`: a paper-only strategy never gets there. */
  readonly state: 'done' | 'current' | 'ahead' | 'closed';
}

/** The stages of a version in order, with where it is; a retired one went as far as its bots tell. */
export function stageTrack({ stage, paperOnly }: Pick<OperatorStrategy, 'stage' | 'paperOnly'>): TrackStep[] {
  if (stage === 'retired') return [];
  const at = TRACK.indexOf(stage);
  return TRACK.map((step, i) => {
    if (i < at) return { stage: step, state: 'done' };
    if (i === at) return { stage: step, state: 'current' };
    return { stage: step, state: paperOnly && (step === 'live' || step === 'published') ? 'closed' : 'ahead' };
  });
}

/** What the button to the next stage says. */
export function stepLabel(to: StrategyStage): string {
  return to === 'published' ? 'Publish' : `Move to ${STAGE_LABEL[to].toLowerCase()}`;
}

/** What the operator confirms before a step. */
export function stepQuestion(name: string, to: StrategyStage, warnings: readonly string[]): string {
  const what: Partial<Record<StrategyStage, string>> = {
    backtest: `Move ${name} to backtest?`,
    paper: `Move ${name} to paper? Its definition is frozen from now on: a change needs a new version.`,
    live: `Move ${name} to live? You will be able to start bots with real funds.`,
    published: `Publish ${name}? Every workspace will be able to run it, in paper and with real funds.`,
    retired: `Retire ${name} for good? No new bot can start with it. The bots that run it are told and go on until they are stopped.`,
  };
  return [what[to] ?? `Move ${name}?`, ...warnings.map((w) => `${w}.`)].join('\n\n');
}

/** "3 bots, 1 active · 7 days · 5 trades, 40% won"; how the bots of a mode went. */
export function runLine(run: StrategyRunResult): string {
  const { bots, active, days, trades, wins } = run;
  if (bots === 0) return 'No bots yet';
  const whole = Math.floor(days);
  const won = trades === 0 ? '' : `, ${percentFormat(0).format((wins / trades) * 100)}% won`;
  return [
    `${String(bots)} ${bots === 1 ? 'bot' : 'bots'}, ${String(active)} active`,
    `longest ${String(whole)} ${whole === 1 ? 'day' : 'days'}`,
    `${String(trades)} ${trades === 1 ? 'trade' : 'trades'}${won}`,
  ].join(' · ');
}

/** The bots' result as a share of their budgets; null without bots. */
export function runPercent({ result, budget }: StrategyRunResult): number | null {
  return percentOf(Number(result), Number(budget));
}

/** What the form of a new bot starts from, when it is opened for a given strategy or bot. */
export interface StartChoice {
  /** `strategyKey` of the version. */
  readonly strategy: string;
  readonly mode?: BotMode | undefined;
  readonly venue?: AccountVenueSlug | undefined;
  readonly walletId?: string | undefined;
  readonly market?: string | undefined;
  readonly budget?: string | undefined;
  readonly risk?: string | undefined;
  readonly sides?: string | undefined;
}

/** The page of a strategy's version in the Lab. */
export const strategyTrialHref = ({ id, version }: Pick<BacktestStrategy, 'id' | 'version'>): string =>
  `/agents/lab/strategy?id=${encodeURIComponent(id)}&v=${String(version)}`;

/** The Bots tab, or the strategy's page in the Lab, with the form open on another version of a bot's strategy, set up as the bot was. */
export function switchHref(bot: BotView, version: number, lab: boolean): string {
  const { market, budget, risk, sides } = bot.params;
  const strategy = `${bot.strategy}@${String(version)}`;
  const query = new URLSearchParams({
    start: strategy,
    mode: bot.mode,
    venue: bot.venue,
    wallet: bot.walletId,
    market,
    budget,
    risk,
    sides,
  });
  if (lab) return `${strategyTrialHref({ id: bot.strategy, version })}&${query.toString()}`;
  return `/agents?tab=bots&${query.toString()}`;
}

/** Reads back `switchHref`; null when the address does not ask for a new bot. */
export function startChoice(query: Pick<URLSearchParams, 'get'>): StartChoice | null {
  const strategy = query.get('start');
  if (strategy === null) return null;
  const mode = query.get('mode');
  const text = (key: string): string | undefined => query.get(key) ?? undefined;
  return {
    strategy,
    mode: mode === 'live' || mode === 'paper' ? mode : undefined,
    venue: venueSlug(query.get('venue')),
    walletId: text('wallet'),
    market: text('market'),
    budget: text('budget'),
    risk: text('risk'),
    sides: text('sides'),
  };
}
