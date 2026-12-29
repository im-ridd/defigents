import { z } from 'zod';
import { accountVenue } from './agents.ts';
import { backtestStrategy, marketPhase } from './backtests.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';
import { tradeOrderView, venueCandleView } from './trading.ts';

/**
 * Bots (Agents 4-6, 4-7, ADR 0044): a strategy of the catalog running on one managed wallet and one
 * market of a perp venue, in paper or live; it decides on Hyperliquid's candles wherever it trades
 * (ADR 0054). A strategy not published yet runs only in the platform's own workspaces
 * (Agents 4-8). Amounts are exact decimals in USDC.
 */

/** Where a strategy's version stands: each stage opens the next, a retired one starts no bot. */
export const strategyStage = z.enum(['draft', 'backtest', 'paper', 'live', 'published', 'retired']);
export type StrategyStage = z.infer<typeof strategyStage>;

export const botMode = z.enum(['paper', 'live']);
export type BotMode = z.infer<typeof botMode>;

export const botStatus = z.enum(['running', 'paused', 'stopped']);
export type BotStatus = z.infer<typeof botStatus>;

export const botParamsView = z.object({
  market: z.string(),
  budget: decimalString,
  risk: z.enum(['low', 'medium', 'high']),
  sides: z.enum(['long', 'short', 'both']),
});

/** The position the bot holds now (in paper: in its books; live: on the venue). */
export const botPositionView = z.object({
  side: z.enum(['long', 'short']),
  size: decimalString,
  entryPrice: decimalString,
  leverage: z.number().int().positive(),
  /** The stop that closes it first now; null when it is not known. */
  stop: decimalString.nullable(),
  /** That stop follows the best price (a trailing stop), instead of staying where it is. */
  stopFollows: z.boolean(),
  /** What it would make at the price now, before the costs of closing; null without a price. */
  unrealized: decimalString.nullable(),
  openedAt: isoDate,
});
export type BotPositionView = z.infer<typeof botPositionView>;

/**
 * A live bot's mandate in force (Agents 4-7, choice 5): what the signer lets it open, until when.
 * The bot opens nothing outside it; the user renews it with the passkey.
 */
export const botMandateView = z.object({
  expiresAt: isoDate,
  /** Highest price a buy may pay and lowest a sell may take (null: that side is not allowed). */
  maxBuyPrice: decimalString.nullable(),
  minSellPrice: decimalString.nullable(),
  maxOrderNotional: decimalString,
  maxTotalNotional: decimalString,
  leverage: z.number().int().positive(),
});
export type BotMandateView = z.infer<typeof botMandateView>;

/** How much Bitcoin moves, against its usual: some strategies open only in one of the two (ADR 0062). */
export const btcSwingsState = z.enum(['calm', 'agitated']);
export const btcSwingsView = z.object({
  state: btcSwingsState,
  since: isoDate,
  /** Its daily moves of the last 30 days over their usual size: calm up to 1. */
  ratio: z.number().nonnegative(),
});
export type BtcSwingsView = z.infer<typeof btcSwingsView>;

/** An entry the bot waits for: the candle must close past `price`, with the other conditions `clear`. */
export const botPlannedEntry = z.object({
  /** Null when no single price decides it (two averages crossing). */
  price: decimalString.nullable(),
  /** Whether the strategy's other conditions hold now; null when unknown. */
  clear: z.boolean().nullable(),
  /** What Bitcoin must become before it may open at all (ADR 0062); null when it already is, or does not matter. */
  waitsForBtc: btcSwingsState.nullable(),
});
export type BotPlannedEntry = z.infer<typeof botPlannedEntry>;

/** Where the bot would act at the close of the candle now forming, computed at the price now. */
export const botPlanView = z.object({
  long: botPlannedEntry.nullable(),
  short: botPlannedEntry.nullable(),
  /** The close past which it leaves an open position of each side. */
  exitLong: decimalString.nullable(),
  exitShort: decimalString.nullable(),
});
export type BotPlanView = z.infer<typeof botPlanView>;

export const botView = z.object({
  id: uuid,
  walletId: uuid,
  walletName: z.string(),
  /** The venue it trades on. */
  venue: accountVenue,
  strategy: z.string(),
  version: z.number().int(),
  strategyName: z.string(),
  /** Its version was retired: the bot goes on until the user stops it or moves to a newer one. */
  retired: z.boolean(),
  /** The newest later version this workspace may start in the bot's mode, if any. */
  newerVersion: z.number().int().positive().nullable(),
  params: botParamsView,
  mode: botMode,
  status: botStatus,
  reason: z.string().nullable(),
  createdAt: isoDate,
  stoppedAt: isoDate.nullable(),
  /** The last point of the curve, and the result since the start (null before the first point). */
  equity: decimalString.nullable(),
  result: decimalString.nullable(),
  /** What it made or lost since midnight UTC, the day of its loss limit; null before the first point. */
  today: decimalString.nullable(),
  position: botPositionView.nullable(),
  /** The candles it decides on (`1h`). */
  timeframe: z.string(),
  /** The market's price now where it trades; null when the venue did not answer. */
  price: decimalString.nullable(),
  /** Null while it warms up, once stopped, or without a price. */
  plan: botPlanView.nullable(),
  trades: z.number().int().nonnegative(),
  /** A stopped live bot: whether its position was closed with it (the kill switch's choice). */
  closeOnStop: z.boolean(),
  /** A live bot's mandate in force; null for a paper bot, or once revoked (stopped). */
  mandate: botMandateView.nullable(),
});
export type BotView = z.infer<typeof botView>;

export const botWalletChoice = z.object({
  id: uuid,
  name: z.string(),
  /** Room for one more bot: one live at a time, several in paper. */
  free: z.object({ paper: z.boolean(), live: z.boolean() }),
  /** The venues it has an account on. */
  venues: z.array(accountVenue),
});

/** A venue bots trade on, and how: with real funds only where they were tried with them. */
export const botVenueChoice = z.object({ slug: accountVenue, modes: z.array(botMode).min(1) });
export type BotVenueChoice = z.infer<typeof botVenueChoice>;

/** What each risk level of a strategy puts at stake; shares of the budget are ratios (0.01 = 1%). */
export const strategyRiskLevel = z.object({
  /** Lost when a trade hits its first stop; null when the strategy does not size by risk. */
  perTrade: z.number().nullable(),
  leverage: z.number().int().positive(),
});

/** The losses past which a bot opens nothing more, as shares of its budget, and its risk levels. */
export const strategyLimits = z.object({
  dailyLoss: z.number(),
  totalLoss: z.number(),
  risk: z.object({ low: strategyRiskLevel, medium: strategyRiskLevel, high: strategyRiskLevel }),
});
export type StrategyLimits = z.infer<typeof strategyLimits>;

/** A strategy's version this workspace may start a bot with. */
export const botStrategy = backtestStrategy.extend({
  stage: strategyStage,
  modes: z.array(botMode).min(1),
  /** The market phases it is meant for. */
  phases: z.array(z.enum(['bear', 'range', 'bull'])),
  limits: strategyLimits,
});
export type BotStrategy = z.infer<typeof botStrategy>;

export const botsResponse = z.object({
  /** Strategies this workspace may start (not published yet: only the platform's own workspaces). */
  strategies: z.array(botStrategy),
  venues: z.array(botVenueChoice),
  wallets: z.array(botWalletChoice),
  bots: z.array(botView),
  /** Null when the history does not tell. */
  btcSwings: btcSwingsView.nullable(),
  /** The platform's cap on one order with real funds, in USDC: a live bot refuses an entry above it. */
  maxOrderNotional: decimalString,
});
export type BotsResponse = z.infer<typeof botsResponse>;

export const startBotBody = z.object({
  walletId: uuid,
  /** Hyperliquid when a page opened before there was a choice does not say it. */
  venue: accountVenue.optional(),
  strategy: z.string().min(1).max(64),
  version: z.number().int().positive(),
  market: z.string().min(1).max(32),
  budget: decimalString,
  risk: z.enum(['low', 'medium', 'high']).optional(),
  sides: z.enum(['long', 'short', 'both']).optional(),
  /** Live asks for a fresh passkey check: it writes the bot's mandate (Agents 4-7). */
  mode: botMode,
});
export type StartBotBody = z.infer<typeof startBotBody>;

export const botParams = tenantParams.extend({ botId: uuid });

/**
 * The kill switch (Agents 4-7): a live bot stops for good; its position is closed at the market,
 * or left with its exits. A paper bot's position always closes.
 */
export const stopBotBody = z.object({ closePosition: z.boolean().optional() });
export type StopBotBody = z.infer<typeof stopBotBody>;

export const botTradeView = z.object({
  side: z.enum(['long', 'short']),
  openedAt: isoDate,
  closedAt: isoDate,
  size: decimalString,
  entryPrice: decimalString,
  exitPrice: decimalString,
  gross: decimalString,
  fees: decimalString,
  funding: decimalString,
  net: decimalString,
  reason: z.string(),
  phase: marketPhase,
});
export type BotTradeView = z.infer<typeof botTradeView>;

export const botEventView = z.object({
  kind: z.string(),
  message: z.string(),
  at: isoDate,
});
export type BotEventView = z.infer<typeof botEventView>;

export const botDetailResponse = z.object({
  bot: botView,
  /** Equity hour by hour, oldest first. */
  curve: z.array(z.object({ at: isoDate, equity: decimalString })),
  /** Newest first. */
  trades: z.array(botTradeView),
  events: z.array(botEventView),
  /** What a live bot sent to the venue, newest first; empty for a paper bot. */
  orders: z.array(tradeOrderView),
});
export type BotDetailResponse = z.infer<typeof botDetailResponse>;

/** The latest candles of the bot's market, of the timeframe it decides on, oldest first. */
export const botChartResponse = z.object({ timeframe: z.string(), candles: z.array(venueCandleView) });
export type BotChartResponse = z.infer<typeof botChartResponse>;
