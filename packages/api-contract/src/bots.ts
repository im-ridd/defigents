import { z } from 'zod';
import { backtestStrategy, marketPhase } from './backtests.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Bots (Agents 4-6, ADR 0044): a strategy of the catalog running on one managed wallet and one
 * market. In this block only in paper, and only for the platform's own workspaces while the
 * strategies are drafts (their publication comes in 4-8). Amounts are exact decimals in USDC.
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

/** The position the bot holds now (in paper: in its books). */
export const botPositionView = z.object({
  side: z.enum(['long', 'short']),
  size: decimalString,
  entryPrice: decimalString,
  leverage: z.number().int().positive(),
  stop: decimalString.nullable(),
  openedAt: isoDate,
});
export type BotPositionView = z.infer<typeof botPositionView>;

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
});
export type BotView = z.infer<typeof botView>;

export const botWalletChoice = z.object({
  id: uuid,
  name: z.string(),
  /** False while another bot runs on it. */
  free: z.boolean(),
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
  /** Only paper in Agents 4-6; live comes with the bot's mandate (4-7). */
  mode: z.literal('paper'),
});
export type StartBotBody = z.infer<typeof startBotBody>;

export const botParams = tenantParams.extend({ botId: uuid });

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
