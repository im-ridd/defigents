import {
  addDecimals,
  applyOrderEvent,
  compareDecimals,
  decimal,
  dependencyOf,
  multiplyDecimals,
  negateDecimal,
  goesOnFirst,
  opensAgainst,
  replacementStep,
  riskRefusals,
  riskRefusalText,
  VenueRefusedError,
  type DecimalString,
  type Instrument,
  type Order,
  type OrderEvent,
  type RiskRefusal,
  type SignedVenueAction,
  type SubmitOutcome,
  type UnsignedVenueAction,
  type VenueAccountState,
  type VenueCancelRequest,
} from '@defigents/core';
import { scopeOf, tradingAccount, venueWallet, type TraderDeps, type TradingAccount } from './deps.ts';
import { errorText, log } from './log.ts';
import { SignerRefusedError } from './signer-client.ts';
import type { StoredOrder, TradeEvent, WalletRef } from './store.ts';

/**
 * Sending a wallet's orders (ADR 0042): each entry with its take profit and stop as one action, the
 * others as many as the venue takes at once (ADR 0051). Checked first (market, pause, risk), written
 * as `submitted` before the signer sees it, signed by the signer, sent to the venue. A send without
 * an answer leaves the orders `unknown`: the reconciliation looks them up by their id, never sends
 * them again.
 */

const ZERO = decimal('0');
const MINUTE_MS = 60_000;
/** A cancel sent and not settled yet is sent again only after this. */
const CANCEL_AGAIN_MS = 30_000;
/** Statuses an order may be cancelled from on the venue. */
const CANCELLABLE = new Set(['submitted', 'open', 'partially_filled', 'unknown']);

type Check =
  | { readonly ok: true; readonly instrument: Instrument; readonly positionId: string | undefined }
  | { readonly ok: false; readonly reason: string };

/**
 * Entries with their exits; exits whose entry already left are refused (they go with it, or not at
 * all). Orders that wait for another (`managedBy`) are not here: they go on their own when it is time.
 */
export function groupsOf(pending: readonly StoredOrder[]): { groups: StoredOrder[][]; orphans: StoredOrder[] } {
  const entries = pending.filter((o) => o.parentId === null && o.managedBy === null);
  const ids = new Set(entries.map((o) => o.order.id));
  const groups = entries.map((entry) => [entry, ...pending.filter((o) => o.parentId === entry.order.id)]);
  const orphans = pending.filter((o) => o.parentId !== null && !ids.has(o.parentId));
  return { groups, orphans };
}

/** Stops before anything else: what protects a position leaves first. `orderOf`: the order that tells. */
function stopsFirst<T>(items: readonly T[], orderOf: (item: T) => StoredOrder | undefined): T[] {
  const isStop = (item: T): boolean => {
    const type = orderOf(item)?.order.intent.type;
    return type !== undefined && goesOnFirst(type);
  };
  return [...items.filter(isStop), ...items.filter((item) => !isStop(item))];
}

/**
 * Orders whose wait is over, one action per order they waited for: the exits of an entry leave
 * together, in the order given, right after the entry fills.
 */
export function readyGroups(ready: readonly StoredOrder[]): StoredOrder[][] {
  const groups = new Map<string, StoredOrder[]>();
  for (const o of ready) {
    const key = `${o.managedBy ?? o.order.id}:${o.mandateId ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups.values()];
}

function signed(size: DecimalString, side: 'buy' | 'sell'): DecimalString {
  return side === 'buy' ? size : negateDecimal(size);
}

function abs(value: DecimalString): DecimalString {
  return compareDecimals(value, ZERO) < 0 ? negateDecimal(value) : value;
}

/** Value held in all markets, at the streamed mark where there is one, else at the entry. */
function exposureOf(account: VenueAccountState, mark: (market: string) => DecimalString | undefined): DecimalString {
  return account.positions.reduce((sum, p) => {
    const price = mark(p.market) ?? p.entryPrice ?? ZERO;
    return addDecimals(sum, multiplyDecimals(abs(p.size), price));
  }, ZERO);
}

function rejectAll(group: readonly Order[], reason: string, at: Date): Order[] {
  return group.map((order) => applyOrderEvent(order, { type: 'rejected', at, reason }));
}

function cancelledLocally(order: Order, reason: string | null, at: Date): Order {
  return { ...applyOrderEvent(order, { type: 'cancelled', at }), reason };
}

/** Each order's events from the venue's answer, item by item. */
function eventsOfOutcome(outcome: SubmitOutcome | undefined, at: Date): OrderEvent[] {
  switch (outcome?.status) {
    case 'open':
    case 'filled':
      return [{ type: 'accepted', at, venueOrderId: outcome.venueOrderId }];
    case 'rejected':
      return [{ type: 'rejected', at, reason: outcome.reason }];
    case 'unknown':
      // The venue cannot say either: looked up like a send without an answer.
      return [{ type: 'timed-out', at }];
    case 'waiting':
    case 'done':
    case undefined:
      // An exit armed when its entry fills, or no answer for it: the reconciliation tells.
      return [];
  }
}

export class OrderSender {
  readonly #deps: TraderDeps;
  readonly #ref: WalletRef;
  readonly #cancelSentAt = new Map<string, number>();

  constructor(deps: TraderDeps, ref: WalletRef) {
    this.#deps = deps;
    this.#ref = ref;
  }

  /** Sends every pending order of the wallet; true when something went to the venue. */
  async sendPending(): Promise<boolean> {
    const { store } = this.#deps;
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    const live = await store.liveOrders(this.#ref, scopeOf(this.#deps));
    // Managed exits never go to the venue themselves: their stops and closes do.
    // Those asked to be cancelled are not sent: the cancel round ends them here.
    const asked = live.filter(
      (o) => o.order.status === 'pending' && o.order.execution === 'native' && !o.cancelRequested,
    );
    if (asked.length === 0) return false;
    const { pending, dropped } = await this.#replacing(live, asked);
    const { groups, orphans } = groupsOf(pending);
    const { ready, gone } = await this.#waiting(live, pending);
    const now = this.#deps.now();
    await store.saveOrders(this.#ref, [
      ...rejectAll(
        orphans.map((o) => o.order),
        'its entry was already sent',
        now,
      ),
      ...gone,
      ...dropped,
    ]);
    let sent = false;
    /** The exits the engine manages itself: it puts their stops back if one ends. */
    const managers = new Set(live.filter((o) => o.order.execution === 'synthetic').map((o) => o.order.id));
    const exits = readyGroups(stopsFirst(ready, (o) => o));
    for (const group of stopsFirst([...groups, ...exits], ([first]) => first))
      sent = (await this.#send(trader, group, managers)) || sent;
    return sent;
  }

  /**
   * Orders at another price wait for the one they replace to be over, but for stops, which go on
   * first (ADR 0053). One whose old order filled meanwhile is dropped with its exits.
   */
  async #replacing(
    live: readonly StoredOrder[],
    asked: readonly StoredOrder[],
  ): Promise<{ pending: StoredOrder[]; dropped: Order[] }> {
    const moving = asked.filter((o) => o.replaces !== null);
    if (moving.length === 0) return { pending: [...asked], dropped: [] };
    const known = new Map(live.map((o) => [o.order.id, o.order]));
    const missing = moving.flatMap((o) => (o.replaces !== null && !known.has(o.replaces) ? [o.replaces] : []));
    for (const found of await this.#deps.store.ordersByIds(this.#ref, missing)) known.set(found.order.id, found.order);
    const steps = new Map(
      moving.map((o) => [o.order.id, replacementStep(o.order, known.get(o.replaces ?? ''))] as const),
    );
    // The exits sent with an entry follow it.
    const stepOf = (o: StoredOrder) => steps.get(o.parentId ?? o.order.id) ?? 'send';
    const now = this.#deps.now();
    return {
      pending: asked.filter((o) => stepOf(o) === 'send'),
      dropped: asked
        .filter((o) => stepOf(o) === 'drop')
        .map((o) => cancelledLocally(o.order, 'the order it replaces filled first', now)),
    };
  }

  /**
   * Orders that wait for another: a take profit step for its entry to fill, a stop for its managed
   * exit to be live. Ready ones go on their own; those whose wait is over for nothing are cancelled.
   */
  async #waiting(
    live: readonly StoredOrder[],
    pending: readonly StoredOrder[],
  ): Promise<{ ready: StoredOrder[]; gone: Order[] }> {
    const waiting = pending.filter((o) => o.parentId === null && o.managedBy !== null);
    if (waiting.length === 0) return { ready: [], gone: [] };
    const known = new Map(live.map((o) => [o.order.id, o.order]));
    const missing = [
      ...new Set(waiting.flatMap((o) => (o.managedBy !== null && !known.has(o.managedBy) ? [o.managedBy] : []))),
    ];
    for (const found of await this.#deps.store.ordersByIds(this.#ref, missing)) known.set(found.order.id, found.order);
    const now = this.#deps.now();
    const ready: StoredOrder[] = [];
    const gone: Order[] = [];
    for (const o of waiting) {
      const manager = o.managedBy === null ? undefined : known.get(o.managedBy);
      const dependency = dependencyOf(manager);
      if (dependency === 'ready') ready.push(o);
      if (dependency === 'gone') {
        const reason = manager?.execution === 'synthetic' ? 'its exit has ended' : 'its entry did not fill';
        gone.push(cancelledLocally(o.order, reason, now));
      }
    }
    return { ready, gone };
  }

  async #send(trader: TradingAccount, group: readonly StoredOrder[], managers: ReadonlySet<string>): Promise<boolean> {
    const { store } = this.#deps;
    const now = this.#deps.now();
    const orders = group.map((o) => o.order);
    const check = await this.#check(trader, group, now);
    if (!check.ok) {
      await store.saveOrders(this.#ref, rejectAll(orders, check.reason, now));
      return false;
    }
    let actions: readonly UnsignedVenueAction[];
    try {
      actions = this.#deps.venue.orderActions(
        group.map((o) => ({
          orderId: o.order.id,
          instrument: check.instrument,
          intent: o.order.intent,
          parentId: o.parentId ?? undefined,
          leverage: o.leverage,
          positionId: check.positionId,
          renewable: o.managedBy !== null && managers.has(o.managedBy),
        })),
        now,
      );
    } catch (error) {
      if (!(error instanceof VenueRefusedError)) throw error;
      await store.saveOrders(this.#ref, rejectAll(orders, error.message, now));
      return false;
    }
    if (!(await this.#leverage(trader, group, check.instrument, now))) return false;
    // Each on its own: one refused by the venue does not stop the others.
    let sent = false;
    for (const unsigned of actions) {
      const own = unsigned.orderIds.flatMap((id) => orders.find((o) => o.id === id) ?? []);
      sent = (await this.#place(trader, group[0]?.mandateId ?? null, own, unsigned)) || sent;
    }
    return sent;
  }

  /** Signs and sends one action, for the orders it is about; true when it went to the venue. */
  async #place(
    trader: TradingAccount,
    mandateId: string | null,
    orders: readonly Order[],
    unsigned: UnsignedVenueAction,
  ): Promise<boolean> {
    const at = this.#deps.now();
    // Written as sent before the signer sees it: from here on the order may exist on the venue.
    const sendBy = unsigned.expiresAt ?? unsigned.arrivesBy ?? null;
    const submitted = orders.map((o) => applyOrderEvent(o, { type: 'submitted', at, sendBy }));
    await this.#deps.store.saveOrders(this.#ref, submitted, { submittedAt: at });
    const action = await this.#sign(submitted, () =>
      this.#deps.signer.signOrder(venueWallet(this.#deps, this.#ref), mandateId, unsigned),
    );
    if (!action) return false;
    await this.#submit(trader, await this.#named(submitted, action), action);
    return true;
  }

  /**
   * Where the signer picks the ids (`VenueAdapter.sentAs`), they are written before the action leaves:
   * without an answer, they are all there is to find the orders again.
   */
  async #named(orders: readonly Order[], action: SignedVenueAction): Promise<readonly Order[]> {
    const ids = this.#deps.venue.sentAs?.(action);
    if (ids === undefined) return orders;
    const named = orders.map((order, i) => ({ ...order, sentAs: ids[i] ?? null }));
    await this.#deps.store.saveOrders(this.#ref, named);
    return named;
  }

  /** Market, execution, pause and the risk engine; a refusal is recorded, not thrown. */
  async #check(trader: TradingAccount, group: readonly StoredOrder[], now: Date): Promise<Check> {
    const entry = group[0];
    if (!entry) return { ok: false, reason: 'empty group' };
    const instrument = await this.#deps.instruments.get(entry.order.intent.market);
    if (!instrument) return { ok: false, reason: 'this market is not traded on the venue' };
    if (group.some((o) => o.order.execution !== 'native' || o.order.intent.market !== instrument.market)) {
      return { ok: false, reason: 'orders the engine watches itself come later' };
    }
    if (!entry.order.intent.reduceOnly) {
      if (trader.paused) return { ok: false, reason: 'the wallet is paused' };
      if (instrument.closeOnly !== undefined) return { ok: false, reason: instrument.closeOnly };
    }
    const account = await this.#deps.venue.account(trader.account);
    const taken = await this.#taken(account, entry);
    if (taken !== undefined) return { ok: false, reason: taken };
    const refusals = await this.#refusals(account, group, instrument, now);
    if (refusals.length === 0) {
      const positionId = account.positions.find((p) => p.market === instrument.market)?.id;
      return { ok: true, instrument, positionId };
    }
    const event: TradeEvent = { kind: 'risk-refused', orderId: entry.order.id, details: { refusals } };
    await this.#deps.store.recordEvents(this.#ref, scopeOf(this.#deps), [event]);
    return { ok: false, reason: `Refused: ${riskRefusalText(refusals)}` };
  }

  /**
   * What is in the way of an entry: where orders do not net (`TradingVenue.nets`), a position or an
   * entry the other way; where they have no ids of ours, an entry like it not yet answered for, for
   * the two could not be told apart.
   */
  async #taken(account: VenueAccountState, { order }: StoredOrder): Promise<string | undefined> {
    const { info, store, venue } = this.#deps;
    const { market, side, reduceOnly } = order.intent;
    if (reduceOnly || (info.nets && venue.features.clientIds)) return undefined;
    const live = await store.liveOrders(this.#ref, scopeOf(this.#deps));
    const entries = live
      .map((o) => o.order)
      .filter((o) => o.id !== order.id && o.status !== 'pending' && o.intent.market === market && !o.intent.reduceOnly);
    const positions = account.positions.filter((p) => p.market === market);
    const others = [
      ...positions.map((p) => (p.size.startsWith('-') ? 'sell' : 'buy')),
      ...entries.map((o) => o.intent.side),
    ];
    if (opensAgainst(info, side, others)) return 'it would open a second position on this market, against yours';
    const unanswered = entries.some((o) => o.status === 'submitted' || o.status === 'unknown');
    return unanswered && !venue.features.clientIds ? 'the order before it on this market has no answer yet' : undefined;
  }

  async #refusals(
    account: VenueAccountState,
    group: readonly StoredOrder[],
    instrument: Instrument,
    now: Date,
  ): Promise<RiskRefusal[]> {
    const { prices, store, limits } = this.#deps;
    const market = instrument.market;
    const held = account.positions.find((p) => p.market === market)?.size ?? ZERO;
    const context = {
      now,
      instrument,
      mark: prices.mark(market),
      position: held,
      accountExposure: exposureOf(account, (m) => prices.mark(m as typeof market)?.price),
      equity: account.equity,
      resultToday: ZERO,
      resultTotal: ZERO,
      ordersLastMinute: await store.sentSince(this.#ref, new Date(now.getTime() - MINUTE_MS)),
      liquidationAfter: null,
    };
    const [entry, ...exits] = group.map((o) => o.order.intent);
    if (!entry) return [];
    // Exits on their own: each against what is held. Take profits and stops close the same coins, one or the other.
    if (entry.reduceOnly) {
      return [...new Set([entry, ...exits].flatMap((exit) => riskRefusals(exit, context, limits)))];
    }
    const refusals = [...riskRefusals(entry, context, limits)];
    // The exits close what the entry opens.
    const after = addDecimals(held, signed(entry.size, entry.side));
    for (const exit of exits) refusals.push(...riskRefusals(exit, { ...context, position: after }, limits));
    return [...new Set(refusals)];
  }

  /** Sets the market's leverage before an entry that asks for it; false (group rejected) when it could not. */
  async #leverage(
    trader: TradingAccount,
    group: readonly StoredOrder[],
    instrument: Instrument,
    now: Date,
  ): Promise<boolean> {
    const entry = group[0];
    if (entry === undefined || entry.leverage === null || entry.order.intent.reduceOnly) return true;
    const { venue, signer, store } = this.#deps;
    const orders = group.map((o) => o.order);
    const market = { instrument, leverage: entry.leverage, cross: entry.crossMargin };
    let reason: string | undefined;
    try {
      for (const unsigned of await venue.leverageActions(trader.account, market, now)) {
        const action = await this.#sign(orders, () =>
          signer.signOrder(venueWallet(this.#deps, this.#ref), entry.mandateId, unsigned),
        );
        if (!action) return false;
        const [outcome] = await venue.submit(trader.account, action);
        reason = outcome?.status === 'rejected' ? outcome.reason : undefined;
        if (reason !== undefined) break;
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    if (reason === undefined) return true;
    // Nothing of the orders was signed yet: they never leave.
    await store.saveOrders(this.#ref, rejectAll(orders, `leverage not set: ${reason}`, this.#deps.now()));
    return false;
  }

  /** The signer's signature, or the orders rejected with its reason: nothing was signed then. */
  async #sign(
    orders: readonly Order[],
    sign: () => Promise<SignedVenueAction>,
  ): Promise<SignedVenueAction | undefined> {
    const { store } = this.#deps;
    try {
      return await sign();
    } catch (error) {
      const now = this.#deps.now();
      const refused = error instanceof SignerRefusedError;
      const reason = refused ? `refused by the signer: ${error.message}` : 'the signer is not available';
      if (refused) {
        const event: TradeEvent = {
          kind: 'signer-refused',
          orderId: orders[0]?.id ?? null,
          details: { code: error.code },
        };
        await store.recordEvents(this.#ref, scopeOf(this.#deps), [event]);
      } else {
        log.warn('signer unavailable', { walletId: this.#ref.walletId, error: errorText(error) });
      }
      await store.saveOrders(this.#ref, rejectAll(orders, reason, now));
      return undefined;
    }
  }

  async #submit(trader: TradingAccount, orders: readonly Order[], action: SignedVenueAction): Promise<void> {
    const { venue, store } = this.#deps;
    let outcomes: readonly SubmitOutcome[];
    try {
      outcomes = await venue.submit(trader.account, action);
    } catch (error) {
      const at = this.#deps.now();
      if (error instanceof VenueRefusedError) {
        await store.saveOrders(this.#ref, rejectAll(orders, error.message, at), { answeredAt: at });
        return;
      }
      // No answer: the orders may or may not be on the venue. The reconciliation looks them up.
      log.warn('send without an answer', { walletId: this.#ref.walletId, error: errorText(error) });
      await store.saveOrders(
        this.#ref,
        orders.map((o) => applyOrderEvent(o, { type: 'timed-out', at })),
      );
      return;
    }
    const at = this.#deps.now();
    const answered = orders.map((order, i) => eventsOfOutcome(outcomes[i], at).reduce(applyOrderEvent, order));
    await store.saveOrders(this.#ref, answered, { answeredAt: at });
  }

  /**
   * Sends the cancels asked for. Orders not sent yet, and managed exits (they are not on the venue),
   * are cancelled here; a managed exit's stop on the venue is cancelled with it.
   */
  async sendCancels(): Promise<boolean> {
    const { store } = this.#deps;
    const live = await store.liveOrders(this.#ref, scopeOf(this.#deps));
    const asked = live.filter((o) => o.cancelRequested);
    if (asked.length === 0) return false;
    const now = this.#deps.now();
    const local = asked.filter((o) => o.order.status === 'pending' || o.order.execution === 'synthetic');
    await store.saveOrders(
      this.#ref,
      local.map((o) => cancelledLocally(o.order, null, now)),
    );
    const ended = new Set(local.filter((o) => o.order.execution === 'synthetic').map((o) => o.order.id));
    const carriers = live.filter((o) => o.managedBy !== null && ended.has(o.managedBy) && !o.cancelRequested);
    await store.requestCancels(
      this.#ref,
      carriers.map((o) => o.order.id),
    );
    const onVenue = [...asked, ...carriers].filter((o) => o.order.execution === 'native');
    return (await this.#cancelOnVenue(onVenue, now)) || local.length > 0;
  }

  async #cancelOnVenue(orders: readonly StoredOrder[], now: Date): Promise<boolean> {
    const due = orders.filter((o) => {
      const last = this.#cancelSentAt.get(o.order.id);
      return CANCELLABLE.has(o.order.status) && (last === undefined || now.getTime() - last > CANCEL_AGAIN_MS);
    });
    const requests: VenueCancelRequest[] = [];
    for (const { order, parentId } of due) {
      const instrument = await this.#deps.instruments.get(order.intent.market);
      if (!instrument) continue;
      const { id: orderId, intent, venueOrderId } = order;
      requests.push({ instrument, orderId, type: intent.type, withEntry: parentId !== null, venueOrderId });
    }
    if (requests.length === 0) return false;
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (!trader) return false;
    for (const r of requests) this.#cancelSentAt.set(r.orderId, now.getTime());
    for (const unsigned of this.#deps.venue.cancelActions(requests, now)) await this.#sendCancel(trader, unsigned);
    return true;
  }

  /** The reconciliation settles what happened; the cancel is sent again later if still open. */
  async #sendCancel(trader: TradingAccount, unsigned: UnsignedVenueAction): Promise<void> {
    const { venue, signer } = this.#deps;
    try {
      const action = await signer.signCancel(venueWallet(this.#deps, this.#ref), unsigned);
      await venue.submit(trader.account, action);
    } catch (error) {
      log.warn('cancel not sent', { walletId: this.#ref.walletId, error: errorText(error) });
    }
  }
}
