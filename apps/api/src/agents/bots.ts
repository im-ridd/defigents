import {
  botParamsView,
  type BacktestStrategy,
  type BotDetailResponse,
  type BotPositionView,
  type BotsResponse,
  type BotView,
  type StartBotBody,
} from '@defigents/api-contract';
import { decimal, HYPERLIQUID, perpAssetId, subtractDecimals } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import {
  catalogStrategy,
  compileStrategy,
  defaultSides,
  parseBotParams,
  sideChoices,
  STRATEGY_CATALOG,
  type StrategyDefinition,
} from '@defigents/strategies';
import { z } from 'zod';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { BotRow, BotsRepository } from './bots-repository.ts';
import type { EngineWaker } from './trading.ts';

/**
 * Bots (Agents 4-6, ADR 0044): start one on a managed wallet, follow it, stop it. The engine runs
 * it. In this block a bot runs in paper only, and the strategies are drafts: they run only in the
 * platform's own workspaces (ADR 0040: paper on the operator's wallets before anyone else's).
 */

const TRADES_SHOWN = 100;
const EVENTS_SHOWN = 100;

export interface BotServiceDeps {
  readonly repository: Pick<
    BotsRepository,
    'list' | 'one' | 'wallets' | 'create' | 'stop' | 'curve' | 'trades' | 'events'
  >;
  readonly access: Pick<AgentsAccess, 'member' | 'manager'>;
  readonly waker: EngineWaker;
  /** The workspaces of the platform's operator (undefined for anyone else). */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
}

/** The position in the paper books the engine saved (its own JSON, read for what is shown). */
const savedPosition = z.object({
  book: z.object({
    ledger: z.object({
      position: z
        .object({
          side: z.enum(['long', 'short']),
          size: z.string(),
          entryPrice: z.string(),
          leverage: z.number().int().positive(),
          stop: z.string().nullable(),
          openedAt: z.number(),
        })
        .nullable(),
    }),
  }),
});

function positionOf(state: unknown): BotPositionView | null {
  const parsed = savedPosition.safeParse(state);
  const position = parsed.success ? parsed.data.book.ledger.position : null;
  if (position === null) return null;
  return {
    side: position.side,
    size: decimal(position.size),
    entryPrice: decimal(position.entryPrice),
    leverage: position.leverage,
    stop: position.stop === null ? null : decimal(position.stop),
    openedAt: new Date(position.openedAt).toISOString(),
  };
}

function strategyName(id: string, version: number): string {
  try {
    return catalogStrategy(id, version).definition.name;
  } catch {
    return id;
  }
}

function strategyView(definition: StrategyDefinition): BacktestStrategy {
  return {
    id: definition.id,
    version: definition.version,
    name: definition.name,
    summary: definition.summary,
    timeframe: definition.timeframe,
    markets: definition.params.markets,
    budget: definition.params.budget,
    risk: definition.params.risk.default,
    sides: [...sideChoices(definition)],
    defaultSides: defaultSides(definition),
  };
}

export function botView(row: BotRow): BotView {
  const params = botParamsView.parse(row.params);
  const equity = row.equity === null ? null : decimal(row.equity);
  return {
    id: row.id,
    walletId: row.walletId,
    walletName: row.walletName,
    strategy: row.strategy,
    version: row.version,
    strategyName: strategyName(row.strategy, row.version),
    params,
    mode: row.mode === 'live' ? 'live' : 'paper',
    status: z.enum(['running', 'paused', 'stopped']).parse(row.status),
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    equity,
    result: equity === null ? null : subtractDecimals(equity, decimal(params.budget)),
    position: positionOf(row.state),
    trades: row.trades,
  };
}

export class BotService {
  readonly #deps: BotServiceDeps;

  constructor(deps: BotServiceDeps) {
    this.#deps = deps;
  }

  async overview(session: SessionContext, tenantId: string): Promise<BotsResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const [rows, wallets, platform] = await Promise.all([
      this.#deps.repository.list(ctx),
      this.#deps.repository.wallets(ctx),
      this.#platform(session, tenantId),
    ]);
    return {
      strategies: platform ? STRATEGY_CATALOG.map((input) => strategyView(compileStrategy(input).definition)) : [],
      wallets: wallets.map((w) => ({ id: w.id, name: w.name, free: !w.busy })),
      bots: rows.map(botView),
    };
  }

  /** Starts a bot in paper on a free managed wallet. No passkey: paper moves no funds. */
  async start(session: SessionContext, tenantId: string, body: StartBotBody): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    if (!(await this.#platform(session, tenantId))) {
      throw new ForbiddenError("This strategy is not published yet: it runs only on the platform's own wallets");
    }
    const { definition } = catalogStrategy(body.strategy, body.version);
    const params = parseBotParams(definition, {
      market: body.market,
      budget: body.budget,
      risk: body.risk,
      sides: body.sides,
    });
    const wallets = await this.#deps.repository.wallets(ctx);
    if (!wallets.some((w) => w.id === body.walletId)) throw new NotFoundError('Wallet not found');
    const botId = await this.#deps.repository.create(ctx, {
      walletId: body.walletId,
      strategy: definition.id,
      version: definition.version,
      market: perpAssetId(HYPERLIQUID, params.market),
      params,
      mode: body.mode,
      started:
        `Started in paper: ${definition.name} v${String(definition.version)} on ${params.market}, ` +
        `budget ${params.budget} USDC, risk ${params.risk}, sides ${params.sides}`,
    });
    await this.#wake(ctx, body.walletId);
    return this.#view(ctx, botId);
  }

  async detail(session: SessionContext, tenantId: string, botId: string): Promise<BotDetailResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const bot = await this.#view(ctx, botId);
    const [curve, trades, events] = await Promise.all([
      this.#deps.repository.curve(ctx, botId),
      this.#deps.repository.trades(ctx, botId, TRADES_SHOWN),
      this.#deps.repository.events(ctx, botId, EVENTS_SHOWN),
    ]);
    return {
      bot,
      curve: curve.map((p) => ({ at: p.at.toISOString(), equity: decimal(p.equity) })),
      trades: trades.map((t) => ({
        side: t.side === 'short' ? 'short' : 'long',
        openedAt: t.openedAt.toISOString(),
        closedAt: t.closedAt.toISOString(),
        size: decimal(t.size),
        entryPrice: decimal(t.entryPrice),
        exitPrice: decimal(t.exitPrice),
        gross: decimal(t.gross),
        fees: decimal(t.fees),
        funding: decimal(t.funding),
        net: decimal(t.net),
        reason: t.reason,
        phase: z.enum(['bull', 'range', 'bear', 'unknown']).catch('unknown').parse(t.phase),
      })),
      events: events.map((e) => ({ kind: e.kind, message: e.message, at: e.at.toISOString() })),
    };
  }

  /** Stops a bot for good; a paper position closes at the market (the engine does it). */
  async stop(session: SessionContext, tenantId: string, botId: string): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const bot = await this.#view(ctx, botId);
    if (bot.status !== 'stopped') {
      await this.#deps.repository.stop(ctx, botId, 'Stopped by the user');
      await this.#wake(ctx, bot.walletId);
    }
    return this.#view(ctx, botId);
  }

  async #view(ctx: TenantContext, botId: string): Promise<BotView> {
    const row = await this.#deps.repository.one(ctx, botId);
    if (row === undefined) throw new NotFoundError('Bot not found');
    return botView(row);
  }

  async #platform(session: SessionContext, tenantId: string): Promise<boolean> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    return workspaces?.includes(tenantId) ?? false;
  }

  async #wake(ctx: TenantContext, walletId: string): Promise<void> {
    // The engine reads its bots again within seconds anyway: a lost wake-up only delays it.
    await this.#deps.waker.wake({ tenantId: ctx.tenantId, walletId }).catch(() => undefined);
  }
}
