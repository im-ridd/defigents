import type { AccountVenueSlug, BotMode, BotStrategy, BotVenueChoice, StrategyLimits } from '@defigents/api-contract';
import { formatPrice, formatUsd } from './format.ts';
import { percent } from './ratios.ts';
import { strategyKey, type StartChoice } from './strategies.ts';
import { PERP_VENUES } from './venues.ts';

/** The form that starts a bot (Agents 4-6, 4-7, 4-9): its draft, and what it says before the start. */

/** The market choice that starts one paper bot on each of the strategy's markets (Lab). */
export const ALL_MARKETS = 'all';

export type RiskChoice = BotStrategy['risk'];
export type SidesChoice = BotStrategy['defaultSides'];

/** Where every bot takes its signals (ADR 0054), and where one trades unless another venue is chosen. */
const HOME: AccountVenueSlug = 'hyperliquid';

export interface StartDraft {
  /** The venue asked for: see `venueFor`. */
  readonly venue: AccountVenueSlug;
  readonly walletId: string;
  /** `strategyKey` of the version. */
  readonly strategy: string;
  readonly market: string;
  readonly budget: string;
  readonly risk: RiskChoice;
  readonly sides: SidesChoice;
  readonly mode: BotMode;
}

const PAPER_BUDGET = 1000;

/** The largest budget whose orders always fit under the platform's cap, at this leverage. */
export function budgetUnderCap(leverage: number, maxOrder: string): number {
  return Math.floor(Number(maxOrder) / leverage);
}

/** A budget to start from: a round sum in paper, one that fits the cap with real funds. */
export function suggestedBudget(strategy: BotStrategy, mode: BotMode, maxOrder: string): string {
  const { min, max } = strategy.budget;
  const { leverage } = strategy.limits.risk[strategy.risk];
  const wanted = mode === 'live' ? Math.floor(budgetUnderCap(leverage, maxOrder) / 10) * 10 : PAPER_BUDGET;
  return String(Math.min(Math.max(wanted, Number(min)), Number(max)));
}

const RISKS: readonly RiskChoice[] = ['low', 'medium', 'high'];

/** The draft for a strategy, set up as asked where the strategy allows it. */
export function startDraft(strategy: BotStrategy, maxOrder: string, choice?: Partial<StartChoice>): StartDraft {
  const asked = choice?.mode ?? 'paper';
  const mode = strategy.modes.includes(asked) ? asked : 'paper';
  return {
    mode,
    venue: choice?.venue ?? HOME,
    walletId: choice?.walletId ?? '',
    strategy: strategyKey(strategy),
    market: strategy.markets.find((m) => m === choice?.market) ?? strategy.markets[0] ?? '',
    budget: choice?.budget ?? suggestedBudget(strategy, mode, maxOrder),
    risk: RISKS.find((r) => r === choice?.risk) ?? strategy.risk,
    sides: strategy.sides.find((s) => s === choice?.sides) ?? strategy.defaultSides,
  };
}

/** The draft moved between paper and live: a budget nobody typed follows the mode's own. */
export function withMode(draft: StartDraft, mode: BotMode, strategy: BotStrategy, maxOrder: string): StartDraft {
  const untouched = draft.budget === suggestedBudget(strategy, draft.mode, maxOrder);
  return {
    ...draft,
    mode,
    budget: untouched ? suggestedBudget(strategy, mode, maxOrder) : draft.budget,
    market: mode === 'live' && draft.market === ALL_MARKETS ? (strategy.markets[0] ?? '') : draft.market,
  };
}

/** The venues a bot may trade on in this mode. */
export function venueChoices(venues: readonly BotVenueChoice[], mode: BotMode): AccountVenueSlug[] {
  return venues.filter((v) => v.modes.includes(mode)).map((v) => v.slug);
}

/** The venue of the draft where the mode allows it: with real funds only some do. */
export function venueFor(venues: readonly BotVenueChoice[], { mode, venue }: StartDraft): AccountVenueSlug {
  return venueChoices(venues, mode).includes(venue) ? venue : HOME;
}

/** Whose money the bot trades, and where. */
export function modeNote(mode: BotMode, venue: AccountVenueSlug): string {
  const { name } = PERP_VENUES[venue];
  if (mode === 'live') return `Trades real USDC on ${name}.`;
  if (venue === HOME) return 'Follows the real market with simulated money.';
  return `Simulated money, with ${name}’s prices and fees. It decides on ${PERP_VENUES[HOME].name}’s candles, like its backtests.`;
}

const NO_ROOM: Readonly<Record<BotMode, string>> = {
  paper: 'No managed wallet has room for another paper bot: stop one, or add a wallet.',
  live: 'A live bot needs a managed wallet of its own, and none is free: stop a live bot, or add a wallet.',
};

/** Why no wallet can take the bot: all are busy, or those with room have no address on the venue's chain. */
export function noWalletNote(mode: BotMode, venue: AccountVenueSlug, someHaveRoom: boolean): string {
  if (!someHaveRoom) return NO_ROOM[mode];
  return `None of the wallets with room can have an account on ${PERP_VENUES[venue].name}: add a wallet.`;
}

/** The markets to choose from; in the lab a paper start may take them all. */
export function marketChoices(
  { markets }: Pick<BotStrategy, 'markets'>,
  mode: BotMode,
  lab: boolean,
): { value: string; label: string }[] {
  const each = markets.map((m) => ({ value: m, label: m }));
  if (!lab || mode === 'live' || each.length < 2) return each;
  return [...each, { value: ALL_MARKETS, label: 'All' }];
}

/** "About 1% of the budget at stake per trade, up to 3x leverage." */
export function riskNote({ risk }: StrategyLimits, level: RiskChoice): string {
  const { perTrade, leverage } = risk[level];
  const upTo = `p to ${String(leverage)}x leverage.`;
  return perTrade === null ? `U${upTo}` : `About ${percent(perTrade)} of the budget at stake per trade, u${upTo}`;
}

/** A budget as a number, null while it is not one. */
export function budgetOf(typed: string): number | null {
  const value = Number(typed.trim());
  return typed.trim() === '' || !Number.isFinite(value) || value <= 0 ? null : value;
}

export interface LiveTerms {
  /** The largest order the passkey allows, and the losses after which it opens nothing more; in USDC. */
  readonly largestOrder: string;
  readonly dailyLoss: string;
  readonly totalLoss: string;
}

/** What a live start puts at stake with this budget; null while the budget is not a number. */
export function liveTerms(limits: StrategyLimits, risk: RiskChoice, typed: string): LiveTerms | null {
  const budget = budgetOf(typed);
  if (budget === null) return null;
  const usd = (value: number): string => formatUsd(String(value));
  return {
    largestOrder: usd(budget * limits.risk[risk].leverage),
    dailyLoss: usd(budget * limits.dailyLoss),
    totalLoss: usd(budget * limits.totalLoss),
  };
}

/**
 * The warning of a live budget whose orders may pass the platform's cap: the engine refuses such an
 * entry whole, it does not make it smaller.
 */
export function capWarning(limits: StrategyLimits, risk: RiskChoice, typed: string, maxOrder: string): string | null {
  const budget = budgetOf(typed);
  const { leverage } = limits.risk[risk];
  if (budget === null || budget * leverage <= Number(maxOrder)) return null;
  const cap = formatPrice(maxOrder);
  const fits = formatPrice(String(budgetUnderCap(leverage, maxOrder)));
  return (
    `With this budget an entry can be larger than ${cap}, the most the platform allows in one order. ` +
    `Such an entry is refused, not made smaller. Up to ${fits} every entry fits.`
  );
}

/** Why the wallet cannot hold the budget; null when it can, or when its funds are not known. */
export function fundsWarning(typed: string, funds: number | null, venue: string): string | null {
  const budget = budgetOf(typed);
  if (budget === null || funds === null || budget <= funds) return null;
  return `The wallet holds ${formatUsd(String(funds))} on ${venue}: lower the budget, or deposit USDC from the wallet’s page.`;
}
