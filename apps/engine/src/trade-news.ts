import {
  compareDecimals,
  decimal,
  endedStatus,
  endingIsNews,
  fillCause,
  isFinalStatus,
  marketSymbol,
  NEVER_ARRIVED,
  orderCause,
  positionNews,
  shownPrice,
  TRADING_VENUES,
  type EndedStatus,
  type FillKind,
  type FillSource,
  type Order,
  type OrderStatus,
  type TradeCause,
  type VenuePositionRecord,
} from '@defigents/core';
import { raiseAlert, schema, type Transaction } from '@defigents/db';
import { catalogStrategy, strategyTitle } from '@defigents/strategies';
import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import { errorText, log } from './log.ts';
import type { VenueScope, WalletRef } from './store.ts';
import { fillSources, marketHistory, type MarketHistory } from './trade-history.ts';
import { walletName } from './wallet-name.ts';

/**
 * What the members are told of a wallet's trades (ADR 0055): a position opened, changed or closed,
 * and the orders that ended without filling. Raised in the transaction that stores the fact, once
 * each, from what is stored: a restart in between neither loses a message nor sends it twice.
 */

const { tradeOrders, tradeFills, tradePositions, tradeEvents, bots } = schema;

type OrderRow = typeof tradeOrders.$inferSelect;

/** The queue of alerts forgets after this long: the same fact is told once. */
const ONCE_S = 30 * 86_400;
/** An exit the engine keeps trying to place is told once in a while, not at every try. */
const RETRIES_S = 3600;
/** An exit that ends this soon after a trade of its market ended with it. */
const SETTLES_MS = 2 * 60_000;
/** After its entry was sent, a position may take this long to be read. */
const UNREAD_MS = 60_000;
const REASON_MAX = 300;

/** A fill stored for the first time. */
export interface NewFill {
  readonly fillId: string;
  readonly orderId: string | null;
  readonly market: string;
  readonly kind: FillKind;
}

export interface TradesRead {
  readonly fills: readonly NewFill[];
  /** Orders whose state changed. */
  readonly orders: readonly Order[];
  /** The venue's positions now. */
  readonly positions: readonly VenuePositionRecord[];
}

/** The trades one message is about. */
interface Told {
  readonly market: string;
  readonly fillIds: ReadonlySet<string>;
  readonly cause: TradeCause;
  /** Null for what the venue did by itself: a liquidation, a deleveraging. */
  readonly order: OrderRow | null;
}

const venueName = (venue: string): string => TRADING_VENUES.find((v) => v.venue === venue)?.name ?? 'the venue';

function botTitle(strategy: string, version: number): string {
  try {
    return `${strategyTitle(catalogStrategy(strategy, version).definition)} v${String(version)}`;
  } catch {
    return `${strategy} v${String(version)}`;
  }
}

async function botNames(tx: Transaction, rows: readonly OrderRow[]): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(rows.flatMap((r) => (r.botId === null ? [] : [r.botId])))];
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ id: bots.id, strategy: bots.strategy, version: bots.version })
    .from(bots)
    .where(inArray(bots.id, ids));
  return new Map(found.map((b) => [b.id, botTitle(b.strategy, b.version)]));
}

async function ordersOf(tx: Transaction, ids: readonly string[]): Promise<OrderRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(tradeOrders)
    .where(inArray(tradeOrders.id, [...new Set(ids)]));
}

/** One transaction inside the other: a message that cannot be written never undoes what it tells. */
async function safely(tx: Transaction, ref: WalletRef, tell: (inner: Transaction) => Promise<void>): Promise<void> {
  try {
    await tx.transaction(tell);
  } catch (error) {
    log.warn('trade alert not raised', { walletId: ref.walletId, error: errorText(error) });
  }
}

/**
 * The trades of an order are told together once it is over; a resting one is told at its first
 * trade too, and says how much of it is filled.
 */
function toldOfOrder(
  row: OrderRow,
  source: FillSource | undefined,
  history: MarketHistory,
  fresh: ReadonlySet<string>,
): Told | null {
  const own = history.fills.filter((f) => f.orderId === row.id);
  const last = own.at(-1);
  if (last === undefined) return null;
  const over = isFinalStatus(row.status as OrderStatus);
  if (!over && own.some((f) => !fresh.has(f.id))) return null;
  const cause = fillCause(last.kind, source);
  return cause === null ? null : { market: row.market, fillIds: new Set(own.map((f) => f.id)), cause, order: row };
}

/** What the venue closed by itself, one message per market. */
function toldOfVenue(fills: readonly NewFill[]): Told[] {
  const told = new Map<string, { market: string; cause: TradeCause; fillIds: Set<string> }>();
  for (const { fillId, orderId, market, kind } of fills) {
    if (orderId !== null || kind === 'trade') continue;
    const key = `${kind}:${market}`;
    const entry = told.get(key) ?? { market, cause: kind, fillIds: new Set<string>() };
    entry.fillIds.add(fillId);
    told.set(key, entry);
  }
  return [...told.values()].map((t) => ({ ...t, order: null }));
}

/** The first trade told: messages go out in the order things happened. */
function startedAt(told: Told, history: MarketHistory): number {
  return history.fills.find((f) => told.fillIds.has(f.id))?.at.getTime() ?? 0;
}

function dedupKeyOf(told: Told, filled: string): string {
  return `fills:${told.order?.id ?? [...told.fillIds].sort((a, b) => a.localeCompare(b))[0] ?? ''}:${filled}`;
}

interface Names {
  readonly wallet: string;
  readonly venue: string;
  readonly bots: ReadonlyMap<string, string>;
}

async function tellPosition(
  tx: Transaction,
  told: Told,
  history: MarketHistory,
  position: VenuePositionRecord | undefined,
  names: Names,
): Promise<void> {
  const { order, cause, fillIds, market } = told;
  const news = positionNews(history.fills, history.funding, {
    fillIds,
    reduceOnly: order?.reduceOnly ?? true,
    held: position?.size ?? decimal('0'),
  });
  if (news === null) return;
  const filling =
    order === null || isFinalStatus(order.status as OrderStatus)
      ? null
      : { filled: news.size, size: decimal(order.size) };
  await raiseAlert(
    tx,
    {
      kind: 'agents.trading.position',
      data: {
        change: news.change,
        side: news.side,
        wallet: names.wallet,
        venue: names.venue,
        market: marketSymbol(market),
        size: news.size,
        price: shownPrice(news.price),
        left: news.left,
        net: news.net,
        leverage: position?.leverage ?? order?.leverage ?? null,
        cause,
        bot: names.bots.get(order?.botId ?? '') ?? null,
        filling,
      },
    },
    { dedupKey: dedupKeyOf(told, news.size), cooldownSeconds: ONCE_S },
  );
}

/** Tells what the trades just stored did to the positions, oldest first. */
export async function tellTrades(tx: Transaction, ref: WalletRef, scope: VenueScope, read: TradesRead): Promise<void> {
  const over = read.orders.filter((o) => isFinalStatus(o.status) && compareDecimals(o.filled, decimal('0')) > 0);
  const ids = [...read.fills.flatMap((f) => (f.orderId === null ? [] : [f.orderId])), ...over.map((o) => o.id)];
  const ofVenue = toldOfVenue(read.fills);
  if (ids.length === 0 && ofVenue.length === 0) return;
  await safely(tx, ref, async (inner) => {
    const rows = await ordersOf(inner, ids);
    const sources = await fillSources(
      inner,
      rows.map((r) => r.id),
    );
    const histories = new Map<string, MarketHistory>();
    for (const { market } of [...rows, ...ofVenue]) {
      if (!histories.has(market)) histories.set(market, await marketHistory(inner, ref, scope, market));
    }
    const historyOf = (market: string): MarketHistory => histories.get(market) ?? { fills: [], funding: [] };
    const fresh = new Set(read.fills.map((f) => f.fillId));
    const told = [
      ...rows.flatMap((row) => toldOfOrder(row, sources.get(row.id), historyOf(row.market), fresh) ?? []),
      ...ofVenue,
    ];
    if (told.length === 0) return;
    const names = {
      wallet: await walletName(inner, ref),
      venue: venueName(scope.venue),
      bots: await botNames(inner, rows),
    };
    const inTime = told.map((t) => ({ t, at: startedAt(t, historyOf(t.market)) })).sort((a, b) => a.at - b.at);
    for (const { t } of inTime) {
      const position = read.positions.find((p) => p.market === t.market);
      await tellPosition(inner, t, historyOf(t.market), position, names);
    }
  });
}

/** Whether a position may be there that the order would have closed. */
async function mayHold(tx: Transaction, row: OrderRow, parent: OrderRow | undefined): Promise<boolean> {
  if (parent !== undefined && !parent.reduceOnly && Date.now() - parent.updatedAt.getTime() < UNREAD_MS) return true;
  const [held] = await tx
    .select({ size: tradePositions.size })
    .from(tradePositions)
    .where(
      and(
        eq(tradePositions.walletId, row.walletId),
        eq(tradePositions.venue, row.venue),
        eq(tradePositions.network, row.network),
        eq(tradePositions.market, row.market),
        ne(tradePositions.size, '0'),
      ),
    )
    .limit(1);
  return held !== undefined;
}

async function justTraded(tx: Transaction, row: OrderRow): Promise<boolean> {
  const [fill] = await tx
    .select({ id: tradeFills.id })
    .from(tradeFills)
    .where(
      and(
        eq(tradeFills.walletId, row.walletId),
        eq(tradeFills.venue, row.venue),
        eq(tradeFills.network, row.network),
        eq(tradeFills.market, row.market),
        gte(tradeFills.at, new Date(row.updatedAt.getTime() - SETTLES_MS)),
      ),
    )
    .limit(1);
  return fill !== undefined;
}

/** The wallet was paused for it, and that message says more. */
async function toldUnanswered(tx: Transaction, row: OrderRow): Promise<boolean> {
  if (row.reason !== NEVER_ARRIVED) return false;
  const [found] = await tx
    .select({ id: tradeEvents.id })
    .from(tradeEvents)
    .where(and(eq(tradeEvents.orderId, row.id), eq(tradeEvents.kind, 'order-unanswered')))
    .limit(1);
  return found !== undefined;
}

function isGone(parent: OrderRow | undefined): boolean {
  if (parent === undefined) return false;
  const ended = endedStatus(parent.status as OrderStatus) !== null;
  return ended && compareDecimals(decimal(parent.filled), decimal('0')) === 0;
}

function reasonText(reason: string | null): string | null {
  if (reason === NEVER_ARRIVED) return 'it never reached the venue';
  return reason?.slice(0, REASON_MAX) ?? null;
}

/** An exit the engine tries again and again, and the guard's, share a key: told once in a while. */
function endingOnce(row: OrderRow, parent: OrderRow | undefined): { dedupKey: string; cooldownSeconds: number } {
  if (row.origin === 'guard') {
    return { dedupKey: `guard-end:${row.walletId}:${row.market}`, cooldownSeconds: RETRIES_S };
  }
  if (parent?.execution === 'synthetic') {
    return { dedupKey: `carrier-end:${parent.id}`, cooldownSeconds: RETRIES_S };
  }
  return { dedupKey: `order-end:${row.id}`, cooldownSeconds: ONCE_S };
}

interface Related {
  readonly parent: OrderRow | undefined;
  readonly replaced: boolean;
  readonly source: FillSource;
}

async function isNews(tx: Transaction, row: OrderRow, status: EndedStatus, related: Related): Promise<boolean> {
  const { parent, replaced, source } = related;
  if (await toldUnanswered(tx, row)) return false;
  return endingIsNews({
    status,
    origin: source.origin,
    reduceOnly: row.reduceOnly,
    execution: row.execution === 'synthetic' ? 'synthetic' : 'native',
    reason: row.reason,
    cancelRequested: row.cancelRequestedAt !== null,
    replaced,
    parentGone: isGone(parent),
    held: row.reduceOnly && (await mayHold(tx, row, parent)),
    justTraded: row.reduceOnly && (await justTraded(tx, row)),
  });
}

/** Tells the orders that ended without filling whole, once stored: refused, cancelled, expired. */
export async function tellEnded(tx: Transaction, ref: WalletRef, changed: readonly Order[]): Promise<void> {
  const ids = changed.filter((o) => endedStatus(o.status) !== null).map((o) => o.id);
  if (ids.length === 0) return;
  await safely(tx, ref, async (inner) => {
    const rows = await ordersOf(inner, ids);
    const parents = await ordersOf(
      inner,
      rows.flatMap((r) => r.parentId ?? r.managedBy ?? []),
    );
    const replacing = await inner
      .select({ replaces: tradeOrders.replaces })
      .from(tradeOrders)
      .where(inArray(tradeOrders.replaces, ids));
    const replaced = new Set(replacing.map((r) => r.replaces));
    const sources = await fillSources(inner, ids);
    const names = { wallet: await walletName(inner, ref), bots: await botNames(inner, rows) };
    // The entry first, then its exits.
    for (const row of [...rows].sort((a, b) => Number(a.reduceOnly) - Number(b.reduceOnly))) {
      const status = endedStatus(row.status as OrderStatus);
      const source = sources.get(row.id);
      if (status === null || source === undefined) continue;
      const parent = parents.find((p) => p.id === (row.parentId ?? row.managedBy));
      const related = { parent, replaced: replaced.has(row.id), source };
      if (!(await isNews(inner, row, status, related))) continue;
      await raiseAlert(
        inner,
        {
          kind: 'agents.trading.ended',
          data: {
            outcome: status,
            what: orderCause(source),
            closes: row.reduceOnly,
            wallet: names.wallet,
            venue: venueName(row.venue),
            market: marketSymbol(row.market),
            side: row.side === 'sell' ? 'sell' : 'buy',
            size: decimal(row.size),
            filled: decimal(row.filled),
            reason: reasonText(row.reason),
            bot: row.botId === null ? null : (names.bots.get(row.botId) ?? null),
          },
        },
        endingOnce(row, parent),
      );
    }
  });
}
