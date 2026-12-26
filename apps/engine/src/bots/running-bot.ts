import {
  compareDecimals,
  decimal,
  multiplyDecimals,
  perpAssetId,
  type AssetId,
  type DecimalString,
  type Instrument,
  type RiskLimits,
  type TradingVenue,
} from '@defigents/core';
import {
  bindStrategy,
  botLeverage,
  catalogStrategy,
  LiveBot,
  newLiveBot,
  newPaperBot,
  PaperBot,
  parseBotParams,
  signalMarket,
  type BacktestCandle,
  type BotParams,
  type BotStrategy,
  type BotTrade,
  type CompiledStrategy,
  type StrategyIntent,
  type CostModel,
  type LiveBotState,
  type PaperBotState,
  timeframeMs,
  type Timeframe,
} from '@defigents/strategies';
import { z } from 'zod';
import type { BotEvent, BotStatus, EquityPoint, StoredBot } from './bot-store.ts';

/**
 * A bot as the engine runs it (Agents 4-6, 4-7): its strategy compiled and bound to its parameters
 * and market, its paper books or its live state, and what happened since the last save.
 */

/** What is waiting to be saved. */
export interface Unsaved {
  trades: BotTrade[];
  events: BotEvent[];
  equity: EquityPoint | null;
  /** The memory changed (a bar, a fill, an exit, the trailing moved). */
  changed: boolean;
  /** Save now rather than at the next interval: a bar, a trade, an event. */
  urgent: boolean;
}

interface BotBase {
  readonly id: string;
  status: BotStatus;
  readonly createdAt: number;
  /** The market it trades. */
  readonly market: AssetId;
  /** The market whose candles it decides on: the same coin where the signals are (ADR 0054). */
  readonly signals: AssetId;
  readonly timeframe: Timeframe;
  readonly barMs: number;
  readonly compiled: CompiledStrategy;
  readonly params: BotParams;
  readonly instrument: Instrument;
  /** Why no position is opened on its market now (too little is traded there); null when one may. Read again now and then. */
  closeOnly: string | null;
  readonly limits: RiskLimits;
  /** Since when the engine follows the live prices without a gap; null while it does not. */
  watchedFrom: number | null;
  /** The last closed candle: its volume and range set the slippage of a fill. */
  lastCandle: BacktestCandle | null;
  /** Start of the hour of the last equity point. */
  equityHour: number;
  savedAt: number;
  /** Not before this (a bot that failed waits a little). */
  retryAt: number;
  lastErrorAt: number;
  readonly unsaved: Unsaved;
}

export interface PaperRunning extends BotBase {
  readonly mode: 'paper';
  readonly paper: PaperBot;
}

/** What a live bot is doing between two looks; in memory only (a restart forgets it, safely). */
export interface LiveWork {
  /** An entry sent, until it filled or ended. */
  entry: { readonly orderId: string; readonly side: 'long' | 'short' } | null;
  /** A close sent, tried again a few times while the position stays open. */
  closing: {
    readonly orderId: string;
    readonly reason: 'exit' | 'reverse' | 'stopped';
    at: number;
    tries: number;
  } | null;
  /** The entry of a reversal: it goes once the close left the position flat, if still fresh. */
  reverse: { readonly intent: Extract<StrategyIntent, { kind: 'open' }>; readonly decidedAt: number } | null;
  /** Since when the venue's position differs from the bot's fills. */
  mismatchSince: number | null;
  /** Not before this: the next read of its fills and orders. */
  lookAt: number;
  /** When the engine started stopping it (a stop that cannot close gives up after a while). */
  stopStartedAt: number | null;
  /** Mandate notices raised, and when: the same is raised again at most hourly. */
  readonly noticed: Map<string, number>;
}

export interface LiveRunning extends BotBase {
  readonly mode: 'live';
  readonly closeOnStop: boolean;
  readonly strategy: BotStrategy;
  readonly live: LiveBot;
  readonly work: LiveWork;
}

export type RunningBot = PaperRunning | LiveRunning;

export function nothingUnsaved(): Unsaved {
  return { trades: [], events: [], equity: null, changed: false, urgent: false };
}

const BPS = decimal('0.0001');

const share = (value: DecimalString, bps: number): DecimalString =>
  multiplyDecimals(value, multiplyDecimals(decimal(String(bps)), BPS));

/**
 * The risk engine's limits of a bot: one order and the position at most the budget times the
 * leverage (what the bot's mandate will allow, Agents 4-7), the strategy's loss limits on the
 * budget, its order rate. The price band and the data age are the engine's.
 */
export function botLimits(
  compiled: CompiledStrategy,
  params: BotParams,
  leverage: number,
  engine: EngineLimits,
): RiskLimits {
  const { protections } = compiled.definition;
  const reach = multiplyDecimals(params.budget, decimal(String(leverage)));
  return {
    maxOrderNotional: least(reach, engine.maxOrderNotional),
    maxMarketExposure: least(reach, engine.maxMarketExposure),
    maxLeverage: Math.min(leverage, engine.maxLeverage ?? leverage),
    maxDailyLoss: share(params.budget, protections.maxDailyLossBps),
    maxTotalLoss: share(params.budget, protections.maxTotalLossBps),
    maxOrdersPerMinute: protections.maxOrdersPerMinute,
    priceBandBps: engine.priceBandBps,
    maxDataAgeMs: engine.maxDataAgeMs,
    minLiquidationDistanceBps: 0,
  };
}

/**
 * The engine's own limits on a bot: the price band and the data age, and for a live bot the
 * platform's caps (what the signer would refuse anyway), so the bot refuses first and says why.
 */
export interface EngineLimits {
  readonly priceBandBps: number;
  readonly maxDataAgeMs: number;
  readonly maxOrderNotional?: DecimalString | undefined;
  readonly maxMarketExposure?: DecimalString | undefined;
  readonly maxLeverage?: number | undefined;
}

function least(value: DecimalString, cap: DecimalString | undefined): DecimalString {
  return cap !== undefined && compareDecimals(cap, value) < 0 ? cap : value;
}

export interface LoadContext {
  /** The venue it trades on. */
  readonly venue: TradingVenue;
  readonly costs: CostModel;
  readonly instrumentOf: (market: AssetId) => Promise<Instrument | undefined>;
  readonly engine: EngineLimits;
  /** The platform's caps, for live bots. */
  readonly platform: Pick<EngineLimits, 'maxOrderNotional' | 'maxMarketExposure' | 'maxLeverage'>;
  readonly now: number;
}

/** The engine's own JSON, checked for its shape before the strategy and the books read it. */
const savedSchema = z.looseObject({
  strategy: z.looseObject({ lastBar: z.number().nullable(), series: z.unknown(), protections: z.unknown() }),
  book: z.looseObject({ ledger: z.looseObject({ cash: z.string() }), accruals: z.array(z.unknown()) }),
  closed: z.array(z.string()),
});

function savedState(raw: unknown): PaperBotState {
  savedSchema.parse(raw);
  return raw as PaperBotState;
}

const liveSavedSchema = z.looseObject({
  strategy: z.looseObject({ lastBar: z.number().nullable(), series: z.unknown(), protections: z.unknown() }),
  closed: z.array(z.string()),
  recordedUntil: z.number(),
  dayStartEquity: z.string(),
  closes: z.record(z.string(), z.string()),
  openSeen: z.number(),
  finished: z.boolean(),
});

function liveSavedState(raw: unknown): LiveBotState {
  liveSavedSchema.parse(raw);
  return raw as LiveBotState;
}

export function newLiveWork(): LiveWork {
  return {
    entry: null,
    closing: null,
    reverse: null,
    mismatchSince: null,
    lookAt: 0,
    stopStartedAt: null,
    noticed: new Map(),
  };
}

/** The bot's market is not (or no longer) a perp of the venue. */
export class BotMarketGoneError extends Error {}

/**
 * Builds a running bot from its row. Throws the strategies' domain errors when the strategy or the
 * parameters are not valid any more, `BotMarketGoneError` when the market is not listed.
 */
export async function runningBot(row: StoredBot, context: LoadContext): Promise<RunningBot> {
  const compiled = catalogStrategy(row.strategy, row.version);
  const params = parseBotParams(compiled.definition, row.params);
  const market = perpAssetId(context.venue.venue, params.market);
  const instrument = await context.instrumentOf(market);
  if (instrument === undefined || market !== row.market) {
    throw new BotMarketGoneError(`${params.market} is not a perp of ${context.venue.name} any more`);
  }
  const strategy = bindStrategy(compiled, { params, instrument, bot: row.id });
  const leverage = botLeverage(compiled.definition, params, instrument);
  const fresh = row.state === null;
  const base: Omit<BotBase, 'limits'> = {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt.getTime(),
    market,
    signals: signalMarket(params.market),
    timeframe: compiled.definition.timeframe,
    barMs: timeframeMs(compiled.definition.timeframe),
    compiled,
    params,
    instrument,
    closeOnly: instrument.closeOnly ?? null,
    watchedFrom: null,
    lastCandle: null,
    equityHour: Number.NEGATIVE_INFINITY,
    savedAt: context.now,
    retryAt: 0,
    lastErrorAt: Number.NEGATIVE_INFINITY,
    unsaved: { ...nothingUnsaved(), changed: fresh, urgent: fresh },
  };
  if (row.mode === 'live') {
    const state = fresh ? newLiveBot(strategy, params.budget, row.createdAt.getTime()) : liveSavedState(row.state);
    return {
      ...base,
      mode: 'live',
      closeOnStop: row.closeOnStop,
      limits: botLimits(compiled, params, leverage, { ...context.engine, ...context.platform }),
      strategy,
      live: new LiveBot(state, { strategy, budget: params.budget }),
      work: newLiveWork(),
    };
  }
  const state = fresh ? newPaperBot(strategy, params.budget, context.now) : savedState(row.state);
  return {
    ...base,
    mode: 'paper',
    limits: botLimits(compiled, params, leverage, context.engine),
    paper: new PaperBot(state, { strategy, budget: params.budget, costs: context.costs, instrument }),
  };
}
