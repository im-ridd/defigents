import { randomUUID } from 'node:crypto';
import {
  accountVenue,
  type AccountVenueSlug,
  botParamsView,
  type BotChartResponse,
  type BotDetailResponse,
  type BotsResponse,
  type BotView,
  type BtcSwingsView,
  type StartBotBody,
  type StopBotBody,
  type StrategyCatalogResponse,
  type VenueCandleView,
} from '@defigents/api-contract';
import {
  compareDecimals,
  decimal,
  perpAssetId,
  venueAccount,
  type BotAlert,
  type BotStage,
  type TradingVenue,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import {
  botLeverage,
  botMandate,
  catalogStrategy,
  parseBotParams,
  SIGNAL_VENUE,
  signalMarket,
  startRefusal,
  strategyTitle,
  type BotParams,
  type StrategyDefinition,
  type Timeframe,
} from '@defigents/strategies';
import { z } from 'zod';
import type { SessionContext } from '../auth/session.ts';
import { BotStateError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import { botView, type ListedMarket } from './bot-view.ts';
import {
  MAX_PAPER_BOTS,
  type BotChange,
  type BotMandateWrite,
  type BotRow,
  type BotWalletRow,
  type BotsRepository,
} from './bots-repository.ts';
import {
  findEntry,
  startContext,
  versionStanding,
  type CatalogEntry,
  type StrategyCatalog,
} from './strategy-catalog.ts';
import { strategyCatalogView } from './strategy-results-view.ts';
import { startableStrategies } from './strategy-view.ts';
import { tradeOrderView } from './trading-repository.ts';
import { marketVenue, SERVED_VENUES, servedVenue } from './trading-venues.ts';
import { MAX_ORDER_NOTIONAL, type BotMarket, type EngineWaker } from './trading.ts';

/**
 * Bots (Agents 4-6, 4-7, ADR 0044): start one on a managed wallet, follow it, pause, resume and
 * stop it. The engine runs it. A live bot starts with its mandate (choice 5), written with the
 * passkey; resuming it or renewing the mandate asks for the passkey again (ADR 0039), pausing and
 * stopping do not: they reduce risk. A strategy's stage says who may start it and how (Agents 4-8):
 * only in the platform's own workspaces until it is published, nowhere once retired. A bot already
 * started goes on whatever becomes of its version, its pauses and its mandate's renewals included. It
 * trades on the venue chosen at the start and decides on Hyperliquid's candles (ADR 0054).
 */

const TRADES_SHOWN = 100;
const EVENTS_SHOWN = 100;
const ORDERS_SHOWN = 50;

type Listed = ReadonlyMap<string, ListedMarket>;

/** What the bots' pages show of the markets now. */
interface MarketNow {
  readonly listed: Listed;
  readonly btcSwings: BtcSwingsView | null;
}

/** The venues as the start of a bot offers them: those where bots trade. */
const VENUE_CHOICES: BotsResponse['venues'] = accountVenue.options
  .map((slug) => ({ slug, modes: [...servedVenue(slug).botModes] }))
  .filter(({ modes }) => modes.length > 0);

/** The venue as a live bot needs it: the wallet ready to trade and the market now (Agents 4-7). */
export interface BotVenue {
  botMarket(ctx: TenantContext, walletId: string, venue: TradingVenue, market: string): Promise<BotMarket>;
  /** Every market it lists, with its price now. */
  listed(venue: TradingVenue): Promise<ReadonlyMap<string, ListedMarket>>;
  /** A market's latest candles, for a bot's chart. */
  chart(venue: TradingVenue, market: string, timeframe: Timeframe): Promise<VenueCandleView[]>;
}

export interface BotServiceDeps {
  readonly repository: Pick<
    BotsRepository,
    | 'list'
    | 'one'
    | 'wallets'
    | 'create'
    | 'stop'
    | 'pause'
    | 'resume'
    | 'renew'
    | 'curve'
    | 'trades'
    | 'events'
    | 'orders'
  >;
  readonly access: Pick<AgentsAccess, 'member' | 'manager' | 'reauth'>;
  readonly waker: EngineWaker;
  readonly venue: BotVenue;
  /** The strategies' versions and where each stands. */
  readonly catalog: Pick<StrategyCatalog, 'entries'>;
  /** Whether Bitcoin is calm or agitated (ADR 0062). */
  readonly btcSwings: { now(now: Date): Promise<BtcSwingsView | null> };
  /** The workspaces of the platform's operator (undefined for anyone else). */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  readonly now?: () => Date;
}

/** A live bot's new mandate, with the wallet's name for its alert. */
interface LiveMandate {
  readonly write: BotMandateWrite;
  readonly walletName: string;
}

function startedText(
  definition: StrategyDefinition,
  params: BotParams,
  venue: TradingVenue,
  live: LiveMandate | null,
): string {
  const what =
    `${strategyTitle(definition)} v${String(definition.version)} on ${params.market} (${venue.name}), ` +
    `budget ${params.budget} USDC, risk ${params.risk}, sides ${params.sides}`;
  if (live === null) return `Started in paper: ${what}`;
  return `Started live: ${what}; ${mandateText(live.write)}`;
}

function mandateText({ mandate }: BotMandateWrite): string {
  const [market] = mandate.markets;
  const buy = market?.maxBuyPrice ?? null;
  const sell = market?.minSellPrice ?? null;
  const band = [buy === null ? null : `buys up to ${buy}`, sell === null ? null : `sells down to ${sell}`].filter(
    (part) => part !== null,
  );
  return (
    `mandate until ${mandate.expiresAt.toISOString().slice(0, 10)}: ${band.join(', ')}, ` +
    `${mandate.maxOrderNotional} USDC an order, ${mandate.maxTotalNotional} in all`
  );
}

function botAlert(bot: BotView, stage: BotStage, reason: string | null, wallet = bot.walletName): BotAlert | null {
  if (bot.mode !== 'live') return null;
  return {
    kind: 'agents.bot',
    data: { stage, wallet, strategy: bot.strategyName, market: bot.params.market, reason },
  };
}

/** The coin of its market, the same on every venue. */
const coinOf = (row: BotRow): string => botParamsView.parse(row.params).market;

function accountsOf(wallet: BotWalletRow): AccountVenueSlug[] {
  return SERVED_VENUES.filter((v) => v.botModes.length > 0 && venueAccount(v, wallet) !== null).map((v) =>
    accountVenue.parse(v.slug),
  );
}

/** A bot as the pages show it, with what became of its strategy's version. */
function shown(
  row: BotRow,
  { listed, btcSwings }: MarketNow,
  entries: readonly CatalogEntry[],
  operator: boolean,
): BotView {
  const mode = row.mode === 'live' ? 'live' : 'paper';
  return botView(
    row,
    {
      trades: listed.get(row.market),
      signals: listed.get(signalMarket(coinOf(row))),
      btcSwings: btcSwings?.state ?? null,
    },
    versionStanding(entries, { strategy: row.strategy, version: row.version, mode }, operator),
  );
}

export class BotService {
  readonly #deps: BotServiceDeps;

  constructor(deps: BotServiceDeps) {
    this.#deps = deps;
  }

  async overview(session: SessionContext, tenantId: string): Promise<BotsResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const [{ rows, markets }, wallets, platform, entries] = await Promise.all([
      this.#deps.repository.list(ctx).then(async (found) => ({ rows: found, markets: await this.#markets(found) })),
      this.#deps.repository.wallets(ctx),
      this.#platform(session, tenantId),
      this.#deps.catalog.entries(),
    ]);
    return {
      strategies: startableStrategies(entries, platform),
      venues: VENUE_CHOICES,
      wallets: wallets.map((w) => ({
        id: w.id,
        name: w.name,
        free: { paper: w.paper < MAX_PAPER_BOTS, live: w.live === 0 },
        venues: accountsOf(w),
      })),
      bots: rows.map((row) => shown(row, markets, entries, platform)),
      btcSwings: markets.btcSwings,
      maxOrderNotional: MAX_ORDER_NOTIONAL,
    };
  }

  /** The strategies the workspace may start, with the results the operator saved (Agents 4-9). */
  async strategies(session: SessionContext, tenantId: string): Promise<StrategyCatalogResponse> {
    await this.#deps.access.member(session, tenantId);
    const [entries, platform] = await Promise.all([this.#deps.catalog.entries(), this.#platform(session, tenantId)]);
    return { strategies: strategyCatalogView(entries, platform) };
  }

  /**
   * Starts a bot on a managed wallet that has room for it. In paper no passkey: it moves no funds. Live: the
   * passkey, the wallet ready to trade, flat on the market and holding the budget; the bot and its
   * mandate are written together.
   */
  async start(session: SessionContext, tenantId: string, body: StartBotBody): Promise<BotView> {
    const live = body.mode === 'live';
    const ctx = await this.#deps.access.manager(session, tenantId, live);
    const venue = servedVenue(body.venue ?? 'hyperliquid');
    if (!venue.botModes.includes(body.mode)) {
      throw new BotStateError(`Bots on ${venue.name} run only in paper for now`);
    }
    const { definition } = catalogStrategy(body.strategy, body.version);
    await this.#mayStart(definition, body.mode, await this.#platform(session, tenantId));
    const params = parseBotParams(definition, {
      market: body.market,
      budget: body.budget,
      risk: body.risk,
      sides: body.sides,
    });
    const wallets = await this.#deps.repository.wallets(ctx);
    const wallet = wallets.find((w) => w.id === body.walletId);
    if (wallet === undefined) throw new NotFoundError('Wallet not found');
    if (venueAccount(venue, wallet) === null) {
      throw new BotStateError(`This wallet has no address for ${venue.name}`);
    }
    const market = perpAssetId(venue.venue, params.market);
    if (venue !== SIGNAL_VENUE) await this.#mayOpen(venue, market, params.market);
    const mandate = live ? await this.#liveMandate(ctx, body.walletId, venue, definition, params, true) : null;
    const started = startedText(definition, params, venue, mandate);
    const botId = await this.#deps.repository.create(ctx, {
      walletId: body.walletId,
      strategy: definition.id,
      version: definition.version,
      market,
      params,
      mode: body.mode,
      started,
      mandate: mandate?.write ?? null,
      alert:
        mandate === null
          ? null
          : {
              kind: 'agents.bot',
              data: {
                stage: 'started',
                wallet: mandate.walletName,
                strategy: strategyTitle(definition),
                market: params.market,
                reason: started,
              },
            },
    });
    await this.#wake(ctx, body.walletId);
    return this.#view(ctx, botId);
  }

  async detail(session: SessionContext, tenantId: string, botId: string): Promise<BotDetailResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const [{ row, markets }, curve, trades, events, orders, entries, platform] = await Promise.all([
      this.#row(ctx, botId).then(async (found) => ({ row: found, markets: await this.#markets([found]) })),
      this.#deps.repository.curve(ctx, botId),
      this.#deps.repository.trades(ctx, botId, TRADES_SHOWN),
      this.#deps.repository.events(ctx, botId, EVENTS_SHOWN),
      this.#deps.repository.orders(ctx, botId, ORDERS_SHOWN),
      this.#deps.catalog.entries(),
      this.#platform(session, tenantId),
    ]);
    return {
      bot: shown(row, markets, entries, platform),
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
      orders: orders.map(tradeOrderView),
    };
  }

  /** The candles the bot decides on, for its chart. */
  async chart(session: SessionContext, tenantId: string, botId: string): Promise<BotChartResponse> {
    await this.#deps.access.member(session, tenantId);
    const row = await this.#row({ tenantId, userId: session.userId }, botId);
    const { timeframe } = catalogStrategy(row.strategy, row.version).definition;
    return { timeframe, candles: await this.#deps.venue.chart(SIGNAL_VENUE, signalMarket(coinOf(row)), timeframe) };
  }

  /**
   * The kill switch: stops a bot for good and revokes its mandate. A paper position closes at the
   * market; a live one too when asked, otherwise it stays with its exits (the engine does both).
   */
  async stop(session: SessionContext, tenantId: string, botId: string, body: StopBotBody = {}): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const bot = await this.#view(ctx, botId);
    if (bot.status === 'stopped') return bot;
    const close = body.closePosition ?? false;
    let message = 'Stopped by the user';
    if (bot.mode === 'live') {
      message += close ? ': its position is closed at the market' : ': its position is left with its exits';
    }
    await this.#deps.repository.stop(
      ctx,
      botId,
      close,
      this.#change(bot, 'stopped', message, { closePosition: close }),
    );
    await this.#wake(ctx, bot.walletId);
    return this.#view(ctx, botId);
  }

  /** Pauses a running bot: it opens nothing and leaves its position to its exits. No passkey. */
  async pause(session: SessionContext, tenantId: string, botId: string): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const bot = await this.#view(ctx, botId);
    if (bot.status === 'stopped') throw new BotStateError('This bot is stopped: start a new one');
    if (bot.status === 'running') {
      await this.#deps.repository.pause(ctx, botId, this.#change(bot, 'paused', 'Paused by the user'));
      await this.#wake(ctx, bot.walletId);
    }
    return this.#view(ctx, botId);
  }

  /**
   * Resumes a paused bot. A live one asks for the passkey and gets a new mandate around the price
   * now: what it may open is decided again by the user (ADR 0039).
   */
  async resume(session: SessionContext, tenantId: string, botId: string): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const bot = await this.#view(ctx, botId);
    if (bot.status === 'stopped') throw new BotStateError('This bot is stopped: start a new one');
    if (bot.status === 'paused') {
      const mandate = bot.mode === 'live' ? await this.#renewal(session, ctx, bot) : null;
      const change = this.#change(bot, 'resumed', 'Resumed by the user', {}, mandate);
      await this.#deps.repository.resume(ctx, botId, mandate?.write ?? null, change);
      await this.#wake(ctx, bot.walletId);
    }
    return this.#view(ctx, botId);
  }

  /** A new mandate for a live bot, around the price now, with the passkey; the old one is revoked. */
  async renew(session: SessionContext, tenantId: string, botId: string): Promise<BotView> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const bot = await this.#view(ctx, botId);
    if (bot.mode !== 'live') throw new BotStateError('A paper bot has no mandate');
    if (bot.status === 'stopped') throw new BotStateError('This bot is stopped: start a new one');
    const mandate = await this.#renewal(session, ctx, bot);
    const change = this.#change(bot, 'renewed', 'Mandate renewed by the user', {}, mandate);
    if (!(await this.#deps.repository.renew(ctx, botId, mandate.write, change))) {
      throw new BotStateError('This bot is stopped: start a new one');
    }
    await this.#wake(ctx, bot.walletId);
    return this.#view(ctx, botId);
  }

  async #renewal(session: SessionContext, ctx: TenantContext, bot: BotView): Promise<LiveMandate> {
    this.#deps.access.reauth(session);
    const { definition } = catalogStrategy(bot.strategy, bot.version);
    const params = parseBotParams(definition, bot.params);
    return this.#liveMandate(ctx, bot.walletId, servedVenue(bot.venue), definition, params, false);
  }

  /**
   * A live bot's mandate around the price now (choice 5). At the start the wallet must be flat on
   * the market and hold the budget; a renewal finds the bot's own position, if any.
   */
  async #liveMandate(
    ctx: TenantContext,
    walletId: string,
    venue: TradingVenue,
    definition: StrategyDefinition,
    params: BotParams,
    starting: boolean,
  ): Promise<LiveMandate> {
    const asset = perpAssetId(venue.venue, params.market);
    const market = await this.#deps.venue.botMarket(ctx, walletId, venue, asset);
    if (starting && market.held) {
      throw new BotStateError(`This wallet holds a position on ${params.market}: close it before a bot trades it`);
    }
    if (starting && compareDecimals(market.funds, params.budget) < 0) {
      throw new BotStateError(`This wallet holds ${market.funds} USDC on ${venue.name}: the budget may not exceed it`);
    }
    const mandate = botMandate({
      id: randomUUID(),
      instrument: market.instrument,
      mark: market.mark,
      params,
      leverage: botLeverage(definition, params, market.instrument),
      now: this.#now(),
    });
    return { write: { mandate, network: market.network }, walletName: market.walletName };
  }

  /** What a user's change writes besides the bot: its log line, the audit, the alert of a live bot. */
  #change(
    bot: BotView,
    stage: Extract<BotStage, 'stopped' | 'paused' | 'resumed'> | 'renewed',
    message: string,
    data: Record<string, unknown> = {},
    mandate: LiveMandate | null = null,
  ): BotChange {
    const text = mandate === null ? message : `${message}; ${mandateText(mandate.write)}`;
    return {
      message: text,
      audit: {
        action: `agents.bot-${stage}`,
        target: bot.id,
        data: { ...data, mandateId: mandate?.write.mandate.id ?? null },
      },
      // A renewal needs no alert: the bot goes on as it was.
      alert: stage === 'renewed' ? null : botAlert(bot, stage, text, mandate?.walletName),
    };
  }

  async #view(ctx: TenantContext, botId: string): Promise<BotView> {
    const [row, entries, platform] = await Promise.all([
      this.#row(ctx, botId),
      this.#deps.catalog.entries(),
      ctx.userId === undefined ? false : this.#platform({ userId: ctx.userId }, ctx.tenantId),
    ]);
    return shown(row, { listed: new Map(), btcSwings: null }, entries, platform);
  }

  /** Refuses a new bot the version's stage does not allow in this workspace and mode. */
  async #mayStart({ id, version }: StrategyDefinition, mode: StartBotBody['mode'], platform: boolean): Promise<void> {
    const entry = findEntry(await this.#deps.catalog.entries(), id, version);
    if (entry === undefined) throw new NotFoundError('Strategy not found');
    const refusal = startRefusal(startContext(entry, platform), mode);
    if (refusal !== null) throw new ForbiddenError(refusal);
  }

  async #row(ctx: TenantContext, botId: string): Promise<BotRow> {
    const row = await this.#deps.repository.one(ctx, botId);
    if (row === undefined) throw new NotFoundError('Bot not found');
    return row;
  }

  /**
   * The markets of the venues these bots trade on and of their signals; the bots are shown without
   * prices when a venue does not answer.
   */
  async #markets(rows: readonly BotRow[]): Promise<MarketNow> {
    const venues = new Set([SIGNAL_VENUE, ...rows.map((row) => marketVenue(row.market).venue)]);
    const [btcSwings, ...lists] = await Promise.all([
      this.#deps.btcSwings.now(this.#now()),
      ...[...venues].map((venue) => this.#deps.venue.listed(venue).catch(() => new Map<string, ListedMarket>())),
    ]);
    return { listed: new Map(lists.flatMap((list) => [...list])), btcSwings };
  }

  /** Refuses a market the venue does not list, or where too little is traded to open a position. */
  async #mayOpen(venue: TradingVenue, market: string, coin: string): Promise<void> {
    const found = (await this.#deps.venue.listed(venue)).get(market);
    if (found === undefined) throw new BotStateError(`${venue.name} does not list ${coin}`);
    if (found.instrument.closeOnly !== undefined) throw new BotStateError(found.instrument.closeOnly);
  }

  async #platform(session: Pick<SessionContext, 'userId'>, tenantId: string): Promise<boolean> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    return workspaces?.includes(tenantId) ?? false;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  async #wake(ctx: TenantContext, walletId: string): Promise<void> {
    // The engine reads its bots again within seconds anyway: a lost wake-up only delays it.
    await this.#deps.waker.wake({ tenantId: ctx.tenantId, walletId }).catch(() => undefined);
  }
}
