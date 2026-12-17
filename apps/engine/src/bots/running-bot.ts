import {
  decimal,
  HYPERLIQUID,
  multiplyDecimals,
  perpAssetId,
  type AssetId,
  type DecimalString,
  type Instrument,
  type RiskLimits,
} from '@defigents/core';
import {
  bindStrategy,
  catalogStrategy,
  newPaperBot,
  PaperBot,
  parseBotParams,
  type BacktestCandle,
  type BotParams,
  type BotTrade,
  type CompiledStrategy,
  type CostModel,
  type PaperBotState,
  timeframeMs,
  type Timeframe,
} from '@defigents/strategies';
import { z } from 'zod';
import type { BotEvent, BotMode, BotStatus, EquityPoint, StoredBot } from './bot-store.ts';

/**
 * A bot as the engine runs it (Agents 4-6): its strategy compiled and bound to its parameters and
 * market, its paper books, and what happened since the last save.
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

export interface RunningBot {
  readonly id: string;
  readonly mode: BotMode;
  status: BotStatus;
  readonly createdAt: number;
  readonly market: AssetId;
  readonly timeframe: Timeframe;
  readonly barMs: number;
  readonly compiled: CompiledStrategy;
  readonly params: BotParams;
  readonly instrument: Instrument;
  readonly paper: PaperBot;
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
  engine: { readonly priceBandBps: number; readonly maxDataAgeMs: number },
): RiskLimits {
  const { protections } = compiled.definition;
  const reach = multiplyDecimals(params.budget, decimal(String(leverage)));
  return {
    maxOrderNotional: reach,
    maxMarketExposure: reach,
    maxLeverage: leverage,
    maxDailyLoss: share(params.budget, protections.maxDailyLossBps),
    maxTotalLoss: share(params.budget, protections.maxTotalLossBps),
    maxOrdersPerMinute: protections.maxOrdersPerMinute,
    priceBandBps: engine.priceBandBps,
    maxDataAgeMs: engine.maxDataAgeMs,
    minLiquidationDistanceBps: 0,
  };
}

export interface LoadContext {
  readonly costs: CostModel;
  readonly instrumentOf: (market: AssetId) => Promise<Instrument | undefined>;
  readonly engine: { readonly priceBandBps: number; readonly maxDataAgeMs: number };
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

/** The bot's market is not (or no longer) a perp of the venue. */
export class BotMarketGoneError extends Error {}

/**
 * Builds a running bot from its row. Throws the strategies' domain errors when the strategy or the
 * parameters are not valid any more, `BotMarketGoneError` when the market is not listed.
 */
export async function runningBot(row: StoredBot, context: LoadContext): Promise<RunningBot> {
  const compiled = catalogStrategy(row.strategy, row.version);
  const params = parseBotParams(compiled.definition, row.params);
  const market = perpAssetId(HYPERLIQUID, params.market);
  const instrument = await context.instrumentOf(market);
  if (instrument === undefined || market !== row.market) {
    throw new BotMarketGoneError(`${params.market} is not a perp of the venue any more`);
  }
  const strategy = bindStrategy(compiled, { params, instrument, bot: row.id });
  const leverage = Math.min(compiled.definition.params.risk.levels[params.risk].leverage, instrument.maxLeverage);
  const state = row.state === null ? newPaperBot(strategy, params.budget, context.now) : savedState(row.state);
  const paper = new PaperBot(state, { strategy, budget: params.budget, costs: context.costs, instrument });
  const fresh = row.state === null;
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    createdAt: row.createdAt.getTime(),
    market,
    timeframe: compiled.definition.timeframe,
    barMs: timeframeMs(compiled.definition.timeframe),
    compiled,
    params,
    instrument,
    paper,
    limits: botLimits(compiled, params, leverage, context.engine),
    watchedFrom: null,
    lastCandle: null,
    equityHour: Number.NEGATIVE_INFINITY,
    savedAt: context.now,
    retryAt: 0,
    lastErrorAt: Number.NEGATIVE_INFINITY,
    unsaved: { ...nothingUnsaved(), changed: fresh, urgent: fresh },
  };
}
