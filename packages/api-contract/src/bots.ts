import { z } from 'zod';
import { backtestStrategy, marketPhase } from './backtests.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Bots (Agents 4-6, 4-7, ADR 0044): a strategy of the catalog running on one managed wallet and one
 * market, in paper or live. Only for the platform's own workspaces while the strategies are drafts
 * (their publication comes in 4-8). Amounts are exact decimals in USDC.
 */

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
  stop: decimalString.nullable(),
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

export const botView = z.object({
  id: uuid,
  walletId: uuid,
  walletName: z.string(),
  strategy: z.string(),
  version: z.number().int(),
  strategyName: z.string(),
  params: botParamsView,
  mode: botMode,
  status: botStatus,
  reason: z.string().nullable(),
  createdAt: isoDate,
  stoppedAt: isoDate.nullable(),
  /** The last point of the curve, and the result since the start (null before the first point). */
  equity: decimalString.nullable(),
  result: decimalString.nullable(),
  position: botPositionView.nullable(),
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
});

export const botsResponse = z.object({
  /** Strategies this workspace may start (drafts: only the platform's own workspaces). */
  strategies: z.array(backtestStrategy),
  wallets: z.array(botWalletChoice),
  bots: z.array(botView),
});
export type BotsResponse = z.infer<typeof botsResponse>;

export const startBotBody = z.object({
  walletId: uuid,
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
});
export type BotDetailResponse = z.infer<typeof botDetailResponse>;
