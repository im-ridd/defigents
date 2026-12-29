import {
  botParamsView,
  type BotMandateView,
  type BotPlannedEntry,
  type BotPlanView,
  type BotPositionView,
  type BotView,
} from '@defigents/api-contract';
import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  type DecimalString,
  type Instrument,
} from '@defigents/core';
import {
  catalogStrategy,
  protectiveStop,
  strategyPlan,
  strategyTitle,
  type CompiledStrategy,
  type PlannedEntry,
  type ProtectedPosition,
  type StrategyState,
  type SwingsState,
} from '@defigents/strategies';
import { z } from 'zod';
import type { BotRow, MandateRow } from './bots-repository.ts';
import type { VersionStanding } from './strategy-catalog.ts';
import { tradeOrderView } from './trading-repository.ts';
import { marketVenue } from './trading-venues.ts';

/** Bots as the pages show them (Agents 4-6, 4-7): built from their rows and the memory the engine saved. */

/** A market of the venue: its rules, and its price now (null when it has none). */
export interface ListedMarket {
  readonly instrument: Instrument;
  readonly price: DecimalString | null;
}

/** The markets of a bot: undefined when their venue does not answer or no longer lists them. */
export interface BotMarkets {
  /** The one it trades. */
  readonly trades: ListedMarket | undefined;
  /** The one whose candles it decides on: the same, unless it trades on another venue (ADR 0054). */
  readonly signals: ListedMarket | undefined;
  /** Whether Bitcoin is calm or agitated now; null when it is not known. */
  readonly btcSwings: SwingsState | null;
}

const savedPrice = z.string().transform((text) => decimal(text));

/** The exits that move a paper position's stop: only what decides where the stop is now. */
const savedTrailing = z.object({
  best: savedPrice.nullable(),
  activation: savedPrice.nullable(),
  distance: z.discriminatedUnion('unit', [
    z.object({ unit: z.literal('bps'), value: z.number() }),
    z.object({ unit: z.literal('price'), value: savedPrice }),
  ]),
  /** Missing in the positions saved before 2026-12-24. */
  stop: savedPrice.optional(),
});
const savedBreakeven = z.object({ afterGainBps: z.number(), offsetBps: z.number(), stop: savedPrice.nullable() });

/** The position in the paper books the engine saved (its own JSON, read for what is shown). */
const savedPosition = z.object({
  book: z.object({
    ledger: z.object({
      position: z
        .object({
          side: z.enum(['long', 'short']),
          size: savedPrice,
          entryPrice: savedPrice,
          leverage: z.number().int().positive(),
          stop: savedPrice.nullable(),
          trailing: savedTrailing.nullable(),
          breakeven: savedBreakeven.nullable(),
          openedAt: z.number(),
        })
        .nullable(),
    }),
  }),
});

/** The moment a live bot saw its position open, from the memory the engine saved. */
const savedOpenSeen = z.object({ openSeen: z.number().nullable() });

type OpenPosition = Omit<BotPositionView, 'unrealized'>;
type CurrentStop = Pick<BotPositionView, 'stop' | 'stopFollows'>;

const UNKNOWN_STOP: CurrentStop = { stop: null, stopFollows: false };

/**
 * The stop a paper position meets first, worked out as the engine does (`protectiveStop`). Its price
 * depends on the market's rules: without them it is not known, and the first stop alone would mislead.
 */
function paperStop(position: ProtectedPosition, instrument: Instrument | undefined): CurrentStop {
  const now = instrument === undefined ? null : protectiveStop(position, instrument);
  return now === null ? UNKNOWN_STOP : { stop: now.price, stopFollows: now.reason === 'trailing' };
}

function paperPosition(state: unknown, instrument: Instrument | undefined): OpenPosition | null {
  const parsed = savedPosition.safeParse(state);
  const position = parsed.success ? parsed.data.book.ledger.position : null;
  if (position === null) return null;
  return {
    side: position.side,
    size: position.size,
    entryPrice: position.entryPrice,
    leverage: position.leverage,
    ...paperStop(position, instrument),
    openedAt: new Date(position.openedAt).toISOString(),
  };
}

/**
 * The stop a live position meets first: the highest under a long, the lowest over a short. It follows
 * the price when a trailing exit placed it.
 */
function nearestStop({ exits }: BotRow, long: boolean): CurrentStop {
  const orders = exits.map(tradeOrderView);
  const trailing = new Set(orders.filter((o) => o.type === 'trailing').map((o) => o.id));
  return orders.reduce<CurrentStop>((nearest, { type, triggerPrice, managedBy }) => {
    if (type !== 'stop' || triggerPrice === null) return nearest;
    const price = decimal(triggerPrice);
    const closer = nearest.stop === null || compareDecimals(price, decimal(nearest.stop)) > 0 === long;
    return closer ? { stop: price, stopFollows: managedBy !== null && trailing.has(managedBy) } : nearest;
  }, UNKNOWN_STOP);
}

/** A live bot's position: the venue's, on its market. */
function livePosition(row: BotRow): OpenPosition | null {
  const held = row.venuePosition;
  const entryPrice = held?.entryPrice ?? null;
  if (held === null || entryPrice === null) return null;
  const size = decimal(held.size);
  const long = compareDecimals(size, decimal('0')) > 0;
  const seen = savedOpenSeen.safeParse(row.state);
  const openedAt = seen.success && seen.data.openSeen !== null ? new Date(seen.data.openSeen) : held.updatedAt;
  return {
    side: long ? 'long' : 'short',
    size: long ? size : negateDecimal(size),
    entryPrice: decimal(entryPrice),
    leverage: held.leverage ?? row.mandate?.maxLeverage ?? 1,
    ...nearestStop(row, long),
    openedAt: openedAt.toISOString(),
  };
}

function mandateView(row: MandateRow | null): BotMandateView | null {
  if (row === null) return null;
  const [market] = z
    .array(z.object({ maxBuyPrice: z.string().nullable(), minSellPrice: z.string().nullable() }))
    .parse(row.markets);
  const optional = (text: string | null | undefined) => (text === null || text === undefined ? null : decimal(text));
  return {
    expiresAt: row.expiresAt.toISOString(),
    maxBuyPrice: optional(market?.maxBuyPrice),
    minSellPrice: optional(market?.minSellPrice),
    maxOrderNotional: decimal(row.maxOrderNotional ?? '0'),
    maxTotalNotional: decimal(row.maxTotalNotional ?? '0'),
    leverage: row.maxLeverage ?? 1,
  };
}

/** The bot's strategy, or null when the catalog no longer has it. */
function strategyOf(row: BotRow): CompiledStrategy | null {
  try {
    return catalogStrategy(row.strategy, row.version);
  } catch {
    return null;
  }
}

function withResult(position: OpenPosition | null, price: DecimalString | null): BotPositionView | null {
  if (position === null) return null;
  if (price === null) return { ...position, unrealized: null };
  const move = subtractDecimals(price, decimal(position.entryPrice));
  const gain = multiplyDecimals(position.side === 'long' ? move : negateDecimal(move), decimal(position.size));
  return { ...position, unrealized: gain };
}

/** The strategy's memory as the engine saved it: its indicators' states are opaque (only the step reads them). */
const savedStrategy = z.object({ strategy: z.object({ lastBar: z.number().nullable(), series: z.looseObject({}) }) });

const optionalPrice = (price: number | null): DecimalString | null =>
  price === null ? null : decimalFromNumber(price);

const entryView = (entry: PlannedEntry | null): BotPlannedEntry | null =>
  entry === null ? null : { ...entry, price: optionalPrice(entry.price) };

type BotSides = BotView['params']['sides'];

function planView(
  row: BotRow,
  strategy: CompiledStrategy | null,
  price: DecimalString | null,
  sides: BotSides,
  btcSwings: SwingsState | null,
): BotPlanView | null {
  const saved = savedStrategy.safeParse(row.state);
  if (strategy === null || price === null || row.status === 'stopped' || !saved.success) return null;
  try {
    const plan = strategyPlan(strategy, saved.data.strategy as unknown as StrategyState, Number(price), btcSwings);
    if (plan === null) return null;
    return {
      long: sides === 'short' ? null : entryView(plan.long),
      short: sides === 'long' ? null : entryView(plan.short),
      exitLong: optionalPrice(plan.exitLong),
      exitShort: optionalPrice(plan.exitShort),
    };
  } catch {
    // A memory this version cannot read (the engine updates first): the bot is shown without its plan.
    return null;
  }
}

/** What it made since midnight UTC; a bot started today counts from its budget. */
function todayResult(row: BotRow, equity: DecimalString | null, budget: string): DecimalString | null {
  return equity === null ? null : subtractDecimals(equity, decimal(row.dayStart ?? budget));
}

/** A bot as the page shows it: its position at the price where it trades, its plan at the one it decides on. */
export function botView(row: BotRow, markets: BotMarkets, standing: VersionStanding): BotView {
  const market = markets.trades;
  const price = market?.price ?? null;
  const params = botParamsView.parse(row.params);
  const live = row.mode === 'live';
  const strategy = strategyOf(row);
  const equity = row.equity === null ? null : decimal(row.equity);
  return {
    id: row.id,
    walletId: row.walletId,
    walletName: row.walletName,
    venue: marketVenue(row.market).slug,
    strategy: row.strategy,
    version: row.version,
    strategyName: strategy === null ? row.strategy : strategyTitle(strategy.definition),
    ...standing,
    params,
    mode: live ? 'live' : 'paper',
    status: z.enum(['running', 'paused', 'stopped']).parse(row.status),
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    equity,
    result: equity === null ? null : subtractDecimals(equity, decimal(params.budget)),
    today: todayResult(row, equity, params.budget),
    position: withResult(live ? livePosition(row) : paperPosition(row.state, market?.instrument), price),
    timeframe: strategy?.definition.timeframe ?? '',
    price,
    plan: planView(row, strategy, markets.signals?.price ?? null, params.sides, markets.btcSwings),
    trades: row.trades,
    closeOnStop: row.closeOnStop,
    mandate: mandateView(row.mandate),
  };
}
