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
} from '@defigents/core';
import {
  catalogStrategy,
  strategyPlan,
  type CompiledStrategy,
  type PlannedEntry,
  type StrategyState,
} from '@defigents/strategies';
import { z } from 'zod';
import type { BotRow, MandateRow } from './bots-repository.ts';
import { tradeOrderView } from './trading-repository.ts';
import type { VersionStanding } from './strategy-catalog.ts';

/** Bots as the pages show them (Agents 4-6, 4-7): built from their rows and the memory the engine saved. */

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

/** The moment a live bot saw its position open, from the memory the engine saved. */
const savedOpenSeen = z.object({ openSeen: z.number().nullable() });

type OpenPosition = Omit<BotPositionView, 'unrealized'>;

function paperPosition(state: unknown): OpenPosition | null {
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

/** The stop a live position meets first: the highest under a long, the lowest over a short. */
function nearestStop({ exits }: BotRow, long: boolean): DecimalString | null {
  return exits.reduce<DecimalString | null>((nearest, row) => {
    const { type, triggerPrice } = tradeOrderView(row);
    if (type !== 'stop' || triggerPrice === null) return nearest;
    const price = decimal(triggerPrice);
    if (nearest === null) return price;
    return compareDecimals(price, nearest) > 0 === long ? price : nearest;
  }, null);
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
    stop: nearestStop(row, long),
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
  entry === null ? null : { price: optionalPrice(entry.price), clear: entry.clear };

type BotSides = BotView['params']['sides'];

function planView(
  row: BotRow,
  strategy: CompiledStrategy | null,
  price: DecimalString | null,
  sides: BotSides,
): BotPlanView | null {
  const saved = savedStrategy.safeParse(row.state);
  if (strategy === null || price === null || row.status === 'stopped' || !saved.success) return null;
  try {
    const plan = strategyPlan(strategy, saved.data.strategy as unknown as StrategyState, Number(price));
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

/** A bot as the page shows it; `price` is its market's now, null when it is not known. */
export function botView(row: BotRow, price: DecimalString | null, standing: VersionStanding): BotView {
  const params = botParamsView.parse(row.params);
  const live = row.mode === 'live';
  const strategy = strategyOf(row);
  const equity = row.equity === null ? null : decimal(row.equity);
  return {
    id: row.id,
    walletId: row.walletId,
    walletName: row.walletName,
    strategy: row.strategy,
    version: row.version,
    strategyName: strategy?.definition.name ?? row.strategy,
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
    position: withResult(live ? livePosition(row) : paperPosition(row.state), price),
    timeframe: strategy?.definition.timeframe ?? '',
    price,
    plan: planView(row, strategy, price, params.sides),
    trades: row.trades,
    closeOnStop: row.closeOnStop,
    mandate: mandateView(row.mandate),
  };
}
