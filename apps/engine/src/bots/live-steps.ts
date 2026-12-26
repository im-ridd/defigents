import { randomUUID } from 'node:crypto';
import {
  closingIntent,
  compareDecimals,
  decimal,
  isFinalStatus,
  isManagedType,
  multiplyDecimals,
  negateDecimal,
  NEW_MANAGED_STATE,
  newOrder,
  regimeAt,
  riskRefusals,
  riskRefusalText,
  wholePosition,
  type AssetId,
  type ClosedPosition,
  type DecimalString,
  type FillSource,
  type OrderType,
  type TradingVenue,
  type TrailDistance,
} from '@defigents/core';
import {
  bookEquity,
  bookSize,
  liveBook,
  MANDATE_NOTICE_TEXT,
  mandateNotice,
  mandateRefusal,
  type BacktestCandle,
  type BotAccount,
  type ExitReason,
  type LiveBook,
  type StrategyIntent,
} from '@defigents/strategies';
import type { Mark } from '../market.ts';
import type { EngineOrder, EngineStore, StoredOrder, VenueScope, WalletRef } from '../store.ts';
import {
  event,
  FRESH_MS,
  freshMark,
  marketRefusal,
  recordTrade,
  sideWord,
  strategyName,
  tradedPrice,
} from './bot-events.ts';
import type { BotNotice, BotStore, LiveData } from './bot-store.ts';
import type { BotMarketData } from './market-data.ts';
import type { LiveRunning } from './running-bot.ts';

/**
 * What a live bot does each round of the engine (Agents 4-7, ADR 0042). Every few seconds, and at
 * once when a candle of its timeframe closed, it reads its fills, its funding, its orders and its
 * mandate: its books come from the venue's fills. At a candle close the strategy decides; an entry
 * passes the bot's risk limits and its mandate, then goes to the venue through the engine's orders
 * (origin `bot`) with its native stop, its managed exits waiting for it; a close is a reduce-only
 * market order, tried again while the position stays open; a reversal's entry waits for the close.
 * The exits themselves are the engine's managed exits (3-7a), like the user's.
 */

const ZERO = decimal('0');
const HOUR = 3_600_000;
const DAY_S = 86_400;
/** How often a live bot reads its fills and orders when nothing is due. */
const LOOK_MS = 5000;
/** The venue's position may differ from the bot's fills this long (a fill not read yet) before it pauses. */
const MISMATCH_MS = 120_000;
/** A close that ended with the position still open goes again after this... */
const CLOSE_AGAIN_MS = 10_000;
/** ...this many times at most. */
const MAX_CLOSE_TRIES = 4;
/** A stop with "close the position" gives up after this and says so. */
const STOP_GIVE_UP_MS = 3 * 60_000;
/** How far from the mark a bot's close may fill: an exit wants the fill. */
const CLOSE_SLIPPAGE_BPS = 100;
/** The same notice is raised again at most this often (the alert itself has its own cooldown). */
const NOTICE_EVERY_MS = 3_600_000;

export interface LiveDeps {
  readonly bots: BotStore;
  readonly orders: EngineStore;
  readonly scope: VenueScope;
  readonly venue: TradingVenue;
  readonly data: BotMarketData;
  /** The price now of a market, of any venue the engine follows. */
  readonly mark: (market: AssetId) => Mark | null;
}

export interface LiveContext {
  readonly deps: LiveDeps;
  readonly ref: WalletRef;
  readonly now: number;
}

/** What one look read. */
interface Look {
  readonly data: LiveData;
  readonly book: LiveBook;
  /** The venue's position on the market, as the last reconciliation stored it. */
  readonly venueSize: DecimalString;
  /** The bot's live orders. */
  readonly orders: readonly StoredOrder[];
  readonly mark: Mark | null;
}

type OpenIntent = Extract<StrategyIntent, { kind: 'open' }>;

const isZero = (value: DecimalString): boolean => compareDecimals(value, ZERO) === 0;

function abs(value: DecimalString): DecimalString {
  return compareDecimals(value, ZERO) < 0 ? negateDecimal(value) : value;
}

function notice(bot: LiveRunning, stage: BotNotice['stage'], reason: string | null): BotNotice {
  return { stage, strategy: strategyName(bot), market: bot.params.market, reason };
}

/** Pauses a running bot with the reason, telling the members when `stage` is given. */
export async function pauseLive(
  bot: LiveRunning,
  ctx: LiveContext,
  reason: string,
  stage: BotNotice['stage'] | null,
): Promise<void> {
  await ctx.deps.bots.pause(ctx.ref, bot.id, reason, stage === null ? null : notice(bot, stage, reason));
  bot.status = 'paused';
  bot.work.reverse = null;
}

const MANAGED_EXITS: Partial<Record<OrderType['kind'], ExitReason>> = {
  trailing: 'trailing',
  breakeven: 'breakeven',
  'time-exit': 'time',
};

function botExit(order: FillSource): ExitReason {
  const managed = order.manager === null ? undefined : MANAGED_EXITS[order.manager];
  if (managed !== undefined) return managed;
  if (order.trigger === 'take-profit') return 'take-profit';
  if (order.trigger === 'stop') return 'stop';
  return 'exit';
}

/** How a trade of the bot ended: the venue's own close, the bot's close, its exits, or someone's. */
export function exitReason(
  closed: ClosedPosition,
  closes: Readonly<Record<string, ExitReason>>,
  orders: ReadonlyMap<string, FillSource>,
): ExitReason {
  if (closed.closingKind !== 'trade') return 'liquidation';
  const id = closed.closingOrderId;
  if (id === undefined) return 'manual';
  const mine = closes[id];
  if (mine !== undefined) return mine;
  const order = orders.get(id);
  if (order === undefined) return 'manual';
  if (order.origin === 'flatten' || order.origin === 'guard') return order.origin;
  return order.origin === 'bot' ? botExit(order) : 'manual';
}

async function read(bot: LiveRunning, ctx: LiveContext): Promise<Look> {
  const { deps, ref } = ctx;
  const request = { botId: bot.id, market: bot.market, since: new Date(bot.createdAt) };
  const data = await deps.bots.liveData(ref, deps.scope, request);
  const live = await deps.orders.liveOrders(ref, deps.scope);
  const positions = await deps.orders.positions(ref, deps.scope);
  return {
    data,
    book: liveBook(bot.params.budget, data),
    venueSize: positions.find((p) => p.market === bot.market)?.size ?? ZERO,
    orders: live.filter((o) => o.botId === bot.id),
    mark: freshMark(bot, deps.mark, ctx.now),
  };
}

/** The entry sent last: how it ended, when it ended without a fill. */
async function followEntry(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<void> {
  const sent = bot.work.entry;
  if (sent === null || look.orders.some((o) => o.order.id === sent.orderId)) return;
  bot.work.entry = null;
  const [found] = await ctx.deps.orders.ordersByIds(ctx.ref, [sent.orderId]);
  if (found === undefined || !isFinalStatus(found.order.status) || !isZero(found.order.filled)) return;
  const why = found.order.reason ?? 'it did not fill';
  const kind = /refused/i.test(why) ? 'refused' : 'unfilled';
  event(bot, kind, `The ${sent.side} entry did not open: ${why}`, { side: sent.side, orderId: sent.orderId }, ctx.now);
}

/** The trades that closed and the position that opened since the last look. */
function observe(bot: LiveRunning, look: Look, ctx: LiveContext): void {
  const regimes = ctx.deps.data.regimes(bot.signals).market;
  const trades = bot.live.record(look.book, {
    reasonOf: (closed, closes) => exitReason(closed, closes, look.data.orders),
    phaseOf: (at) => regimeAt(regimes, at) ?? 'unknown',
  });
  for (const trade of trades) recordTrade(bot, trade);
  const opened = bot.live.newlyOpened(look.book);
  if (opened === null) return;
  bot.unsaved.changed = true;
  event(
    bot,
    'opened',
    `${sideWord(opened.side)} ${opened.size} ${bot.params.market} at ${opened.entryPrice}`,
    { side: opened.side, size: opened.size, price: opened.entryPrice },
    opened.openedAt.getTime(),
  );
}

/** A position the bot's fills do not explain, for two minutes: it pauses and tells. */
async function checkPosition(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  const own = bookSize(look.book);
  if (compareDecimals(look.venueSize, own) === 0) {
    bot.work.mismatchSince = null;
    return false;
  }
  bot.work.mismatchSince ??= ctx.now;
  if (ctx.now - bot.work.mismatchSince < MISMATCH_MS) return false;
  const reason =
    `${ctx.deps.venue.name} holds ${look.venueSize} ${bot.params.market} on this wallet, the bot's own fills ${own}: ` +
    'check the wallet, then resume or stop the bot';
  await pauseLive(bot, ctx, reason, 'unknown-position');
  return true;
}

function riskRefusal(bot: LiveRunning, intent: OpenIntent, account: BotAccount, ctx: LiveContext): string | null {
  // The risk engine sees the price as it is, stale or not: it says which.
  const mark = ctx.deps.mark(bot.market);
  const exposure = mark === null ? ZERO : abs(multiplyDecimals(account.position, mark.price));
  const refusals = riskRefusals(
    intent.ticket.entry,
    {
      now: new Date(ctx.now),
      instrument: bot.instrument,
      mark,
      position: account.position,
      accountExposure: exposure,
      equity: account.equity,
      resultToday: account.resultToday,
      resultTotal: account.resultTotal,
      ordersLastMinute: 0,
      liquidationAfter: null,
    },
    bot.limits,
  );
  return refusals.length === 0 ? marketRefusal(bot, ctx.deps.mark, ctx.now) : riskRefusalText(refusals);
}

function entryOrders(bot: LiveRunning, intent: OpenIntent, mandateId: string, at: Date): EngineOrder[] {
  const entry = newOrder(randomUUID(), { ...intent.ticket.entry, bot: bot.id }, 'native', at);
  const base = { origin: 'bot', botId: bot.id, triggeredAt: at } as const;
  const exits = intent.ticket.exits.map((exit): EngineOrder => {
    const execution = isManagedType(exit.intent.type) ? 'synthetic' : 'native';
    return {
      ...base,
      order: newOrder(randomUUID(), { ...exit.intent, bot: bot.id }, execution, at),
      parentId: exit.withEntry ? entry.id : null,
      managedBy: exit.withEntry ? null : entry.id,
      mandateId: exit.withEntry ? mandateId : null,
    };
  });
  return [{ ...base, order: entry, managedBy: null, parentId: null, leverage: intent.leverage, mandateId }, ...exits];
}

/** An entry, after the bot's risk limits and its mandate; a refusal is an event, not an error. */
async function placeEntry(bot: LiveRunning, intent: OpenIntent, look: Look, account: BotAccount, ctx: LiveContext) {
  const use = look.data.mandate;
  const why =
    use === null
      ? 'the bot has no mandate in force: renew it'
      : (mandateRefusal(use, intent.ticket.entry, new Date(ctx.now)) ?? riskRefusal(bot, intent, account, ctx));
  if (use === null || why !== null) {
    event(bot, 'refused', `The ${intent.side} entry was refused: ${why ?? ''}`, { side: intent.side }, ctx.now);
    return false;
  }
  const at = new Date(ctx.now);
  const orders = entryOrders(bot, intent, use.mandate.id, at);
  await ctx.deps.orders.addOrders(ctx.ref, ctx.deps.scope, orders);
  const { entry } = intent.ticket;
  const worst = entry.type.kind === 'market' ? entry.type.worstPrice : null;
  const bound = worst === null ? '' : `, worst price ${worst}`;
  bot.work.entry = { orderId: orders[0]?.order.id ?? '', side: intent.side };
  bot.work.lookAt = 0;
  event(
    bot,
    'placed',
    `${sideWord(intent.side)} ${entry.size} ${bot.params.market} sent at market${bound}, leverage ${String(intent.leverage)}x`,
    { side: intent.side, size: entry.size, worstPrice: worst, leverage: intent.leverage },
    ctx.now,
  );
  return true;
}

/** A reduce-only market close of what the venue holds; false when there is nothing to close or no price. */
async function placeClose(
  bot: LiveRunning,
  look: Look,
  reason: 'exit' | 'reverse' | 'stopped',
  ctx: LiveContext,
): Promise<boolean> {
  const size = wholePosition(bot.instrument, look.venueSize);
  const price = look.mark?.price ?? bot.lastCandle?.close;
  if (size === null || price === undefined) return false;
  const intent = { ...closingIntent(bot.instrument, look.venueSize, size, price, CLOSE_SLIPPAGE_BPS), bot: bot.id };
  const at = new Date(ctx.now);
  const order = newOrder(randomUUID(), intent, 'native', at);
  await ctx.deps.orders.addOrders(ctx.ref, ctx.deps.scope, [
    { order, managedBy: null, origin: 'bot', botId: bot.id, triggeredAt: at },
  ]);
  bot.live.noteClose(order.id, reason);
  const tries = bot.work.closing?.tries ?? 0;
  bot.work.closing = { orderId: order.id, reason, at: ctx.now, tries: tries + 1 };
  bot.work.lookAt = 0;
  bot.unsaved.changed = true;
  bot.unsaved.urgent = true;
  return true;
}

/** A close sent: done once the position is flat; placed again while it is not, a few times. */
async function followClose(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  const closing = bot.work.closing;
  if (closing === null) return false;
  if (isZero(look.venueSize)) {
    bot.work.closing = null;
    return false;
  }
  if (look.orders.some((o) => o.order.id === closing.orderId) || ctx.now - closing.at < CLOSE_AGAIN_MS) return false;
  if (closing.tries >= MAX_CLOSE_TRIES) {
    bot.work.closing = null;
    const message = `The bot could not close its position after ${String(closing.tries)} tries: close it by hand`;
    event(bot, 'error', message, { reason: closing.reason }, ctx.now);
    await ctx.deps.bots.alert(ctx.ref, {
      notice: notice(bot, 'error', message),
      once: { dedupKey: `bot-close:${bot.id}:${closing.orderId}`, cooldownSeconds: DAY_S },
    });
    return false;
  }
  return placeClose(bot, look, closing.reason, ctx);
}

async function trail(bot: LiveRunning, distance: TrailDistance, look: Look, ctx: LiveContext): Promise<void> {
  const exits = look.orders.filter(
    (o) => o.order.execution === 'synthetic' && o.order.intent.type.kind === 'trailing' && !o.cancelRequested,
  );
  for (const exit of exits) {
    const state = { ...(exit.engineState ?? NEW_MANAGED_STATE), distance };
    await ctx.deps.orders.saveManagedState(ctx.ref, exit.order.id, state);
  }
}

interface Decided {
  readonly look: Look;
  readonly account: BotAccount;
  readonly closeAt: number;
}

/** The intents of a bar, in order: a reversal's entry waits for its close. */
async function execute(
  bot: LiveRunning,
  intents: readonly StrategyIntent[],
  bar: Decided,
  ctx: LiveContext,
): Promise<boolean> {
  let acted = false;
  let closing = false;
  for (const intent of intents) {
    if (intent.kind === 'trail') {
      await trail(bot, intent.distance, bar.look, ctx);
    } else if (intent.kind === 'close') {
      closing = await placeClose(bot, bar.look, intent.reason, ctx);
      acted ||= closing;
    } else if (closing || !isZero(bar.look.venueSize)) {
      bot.work.reverse = { intent, decidedAt: bar.closeAt };
    } else {
      acted = (await placeEntry(bot, intent, bar.look, bar.account, ctx)) || acted;
    }
  }
  return acted;
}

async function blocked(bot: LiveRunning, block: { reason: string; message: string }, ctx: LiveContext) {
  event(bot, 'blocked', block.message, { reason: block.reason }, ctx.now);
  if (block.reason !== 'daily-loss' && block.reason !== 'total-loss') return;
  const day = Math.floor(ctx.now / (DAY_S * 1000));
  await ctx.deps.bots.alert(ctx.ref, {
    notice: notice(bot, 'loss-limit', `It opens nothing new: ${block.message}.`),
    once: { dedupKey: `bot-loss:${bot.id}:${block.reason}:${String(day)}`, cooldownSeconds: DAY_S },
  });
}

/** One closed candle of the bot's timeframe; true when it placed something. */
async function stepBar(bot: LiveRunning, candle: BacktestCandle, look: Look, ctx: LiveContext): Promise<boolean> {
  const { now } = ctx;
  const closeAt = candle.start.getTime() + bot.barMs;
  const regimes = ctx.deps.data.regimes(bot.signals);
  const account = bot.live.account(look.book, look.mark?.price ?? candle.close, now);
  const step = bot.live.bar(
    candle,
    { market: regimeAt(regimes.market, closeAt), btc: regimeAt(regimes.btc, closeAt) },
    account,
    tradedPrice(bot, ctx.deps.mark, closeAt, now),
  );
  bot.lastCandle = candle;
  bot.unsaved.changed = true;
  bot.unsaved.urgent = true;
  // The warm-up before the bot started decides nothing.
  if (closeAt < bot.createdAt) return false;
  if (step.blocked !== null) await blocked(bot, step.blocked, ctx);
  if (step.intents.length === 0) return false;
  const fresh = now - closeAt <= FRESH_MS;
  // Exits still go late: a late exit is better than a position the strategy no longer wants.
  const intents = fresh ? step.intents : step.intents.filter((i) => i.kind !== 'open');
  if (intents.length < step.intents.length) {
    const at = new Date(closeAt).toISOString();
    event(bot, 'missed', `The entry decided at ${at} came too late to be placed`, { closedAt: at }, now);
  }
  return execute(bot, intents, { look, account, closeAt }, ctx);
}

async function stepBars(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  const candles = ctx.deps.data.candlesAfter(bot.signals, bot.timeframe, bot.live.lastBar());
  let acted = false;
  for (const candle of candles) {
    if (candle.start.getTime() + bot.barMs > ctx.now) break;
    acted = (await stepBar(bot, candle, look, ctx)) || acted;
  }
  return acted;
}

/** A reversal's entry: placed once its close left the position flat, while still fresh. */
async function reverseEntry(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  const pending = bot.work.reverse;
  if (pending === null) return false;
  const fresh = ctx.now - pending.decidedAt <= FRESH_MS;
  const flat = isZero(look.venueSize) && isZero(bookSize(look.book));
  if (fresh && !flat) return false;
  bot.work.reverse = null;
  if (!fresh) {
    const at = new Date(pending.decidedAt).toISOString();
    event(bot, 'missed', `The reversal decided at ${at} could not open in time`, { closedAt: at }, ctx.now);
    return false;
  }
  const account = bot.live.account(look.book, look.mark?.price ?? null, ctx.now);
  return placeEntry(bot, pending.intent, look, account, ctx);
}

/** Tells the members when the mandate needs renewing (once an hour at most from here). */
async function noticeMandate(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<void> {
  const use = look.data.mandate;
  const kind = use === null ? 'expired' : mandateNotice(use, look.mark?.price ?? null, new Date(ctx.now));
  if (kind === null) return;
  const key = `bot-mandate:${use?.mandate.id ?? bot.id}:${kind}`;
  if (ctx.now - (bot.work.noticed.get(key) ?? Number.NEGATIVE_INFINITY) < NOTICE_EVERY_MS) return;
  bot.work.noticed.set(key, ctx.now);
  await ctx.deps.bots.alert(ctx.ref, {
    notice: notice(bot, 'mandate', MANDATE_NOTICE_TEXT[kind]),
    once: { dedupKey: key, cooldownSeconds: kind === 'expiring' ? 7 * DAY_S : DAY_S },
  });
}

async function trading(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  if (bot.status === 'running' && (await checkPosition(bot, look, ctx))) return false;
  let acted = false;
  if (bot.status === 'running') acted = await stepBars(bot, look, ctx);
  acted = (await followClose(bot, look, ctx)) || acted;
  if (bot.status === 'running') acted = (await reverseEntry(bot, look, ctx)) || acted;
  else bot.work.reverse = null;
  await noticeMandate(bot, look, ctx);
  return acted;
}

/**
 * A stopped bot: its entries are cancelled; with the kill switch's "close", every order of it too
 * and its position closed at the market. Finished once that is done (or given up, and told).
 */
async function stopping(bot: LiveRunning, look: Look, ctx: LiveContext): Promise<boolean> {
  bot.work.stopStartedAt ??= ctx.now;
  bot.work.reverse = null;
  const closingId = bot.work.closing?.orderId;
  const ending = look.orders.filter((o) => o.order.id !== closingId && (bot.closeOnStop || !o.order.intent.reduceOnly));
  const cancel = ending.filter((o) => !o.cancelRequested).map((o) => o.order.id);
  if (cancel.length > 0) await ctx.deps.orders.requestCancels(ctx.ref, cancel);
  const acted = cancel.length > 0;
  const open = bot.closeOnStop && !isZero(look.venueSize);
  if (open && ctx.now - bot.work.stopStartedAt <= STOP_GIVE_UP_MS) {
    const placed =
      bot.work.closing === null ? await placeClose(bot, look, 'stopped', ctx) : await followClose(bot, look, ctx);
    return placed || acted;
  }
  if (open) {
    const message = 'The bot was stopped but its position could not be closed: close it by hand';
    event(bot, 'error', message, {}, ctx.now);
    await ctx.deps.bots.alert(ctx.ref, {
      notice: notice(bot, 'error', message),
      once: { dedupKey: `bot-stop:${bot.id}`, cooldownSeconds: DAY_S },
    });
  } else if (ending.length > 0 && ctx.now - bot.work.stopStartedAt <= STOP_GIVE_UP_MS) {
    return acted;
  }
  bot.live.finish();
  bot.unsaved.changed = true;
  bot.unsaved.urgent = true;
  return acted;
}

function markEquity(bot: LiveRunning, look: Look, now: number): void {
  const hour = Math.floor(now / HOUR) * HOUR;
  if (hour <= bot.equityHour) return;
  bot.equityHour = hour;
  bot.unsaved.equity = { at: new Date(hour), equity: bookEquity(look.book, look.mark?.price ?? null) };
}

/** Whether to look now: on its clock, or at once when a candle of its timeframe closed. */
function due(bot: LiveRunning, ctx: LiveContext): boolean {
  if (ctx.now >= bot.work.lookAt) return true;
  if (bot.status !== 'running') return false;
  const [next] = ctx.deps.data.candlesAfter(bot.signals, bot.timeframe, bot.live.lastBar());
  return next !== undefined && next.start.getTime() + bot.barMs <= ctx.now;
}

/** One round of a live bot; true when it placed orders or asked for cancels (a send follows). */
export async function liveRound(bot: LiveRunning, ctx: LiveContext): Promise<boolean> {
  if (!due(bot, ctx)) return false;
  bot.work.lookAt = ctx.now + LOOK_MS;
  const look = await read(bot, ctx);
  observe(bot, look, ctx);
  await followEntry(bot, look, ctx);
  const acted = bot.status === 'stopped' ? await stopping(bot, look, ctx) : await trading(bot, look, ctx);
  markEquity(bot, look, ctx.now);
  return acted;
}
