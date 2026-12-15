import {
  addDecimals,
  applyOrderEvent,
  compareDecimals,
  decimal,
  multiplyDecimals,
  negateDecimal,
  riskRefusals,
  VenueRefusedError,
  type DecimalString,
  type Instrument,
  type Order,
  type OrderEvent,
  type SignedVenueAction,
  type SubmitOutcome,
  type UnsignedVenueAction,
  type VenueAccountState,
} from '@defigents/core';
import { scopeOf, venueWallet, type TraderDeps } from './deps.ts';
import { errorText, log } from './log.ts';
import { SignerRefusedError } from './signer-client.ts';
import type { EngineWallet, StoredOrder, TradeEvent, WalletRef } from './store.ts';

/**
 * Sending a wallet's orders (ADR 0042): each entry with its take profit and stop as one action.
 * Checked first (market, pause, risk), written as `submitted` before the signer sees it, signed by
 * the signer, sent to the venue. A send without an answer leaves the orders `unknown`: the
 * reconciliation looks them up by their id, never sends them again.
 */

const ZERO = decimal('0');
const MINUTE_MS = 60_000;
/** A cancel sent and not settled yet is sent again only after this. */
const CANCEL_AGAIN_MS = 30_000;
/** Statuses an order may be cancelled from on the venue. */
const CANCELLABLE = new Set(['submitted', 'open', 'partially_filled', 'unknown']);

type Check = { readonly ok: true; readonly instrument: Instrument } | { readonly ok: false; readonly reason: string };

/** Entries with their exits; exits whose entry already left are refused (they go with it, or not at all). */
export function groupsOf(pending: readonly StoredOrder[]): { groups: StoredOrder[][]; orphans: StoredOrder[] } {
  const entries = pending.filter((o) => o.parentId === null);
  const ids = new Set(entries.map((o) => o.order.id));
  const groups = entries.map((entry) => [entry, ...pending.filter((o) => o.parentId === entry.order.id)]);
  const orphans = pending.filter((o) => o.parentId !== null && !ids.has(o.parentId));
  return { groups, orphans };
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

/** Each order's events from the venue's answer, item by item. */
function eventsOfOutcome(outcome: SubmitOutcome | undefined, at: Date): OrderEvent[] {
  switch (outcome?.status) {
    case 'open':
    case 'filled':
      return [{ type: 'accepted', at, venueOrderId: outcome.venueOrderId }];
    case 'rejected':
      return [{ type: 'rejected', at, reason: outcome.reason }];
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
    const wallet = await store.wallet(this.#ref);
    if (!wallet) return false;
    const pending = (await store.liveOrders(this.#ref, scopeOf(this.#deps))).filter(
      (o) => o.order.status === 'pending',
    );
    if (pending.length === 0) return false;
    const { groups, orphans } = groupsOf(pending);
    const now = this.#deps.now();
    await store.saveOrders(
      this.#ref,
      rejectAll(
        orphans.map((o) => o.order),
        'its entry was already sent',
        now,
      ),
    );
    let sent = false;
    for (const group of groups) sent = (await this.#send(wallet, group)) || sent;
    return sent;
  }

  async #send(wallet: EngineWallet, group: readonly StoredOrder[]): Promise<boolean> {
    const { store } = this.#deps;
    const now = this.#deps.now();
    const orders = group.map((o) => o.order);
    const check = await this.#check(wallet, group, now);
    if (!check.ok) {
      await store.saveOrders(this.#ref, rejectAll(orders, check.reason, now));
      return false;
    }
    const entry = group[0];
    if (!entry) return false;
    let unsigned: UnsignedVenueAction;
    try {
      unsigned = this.#deps.venue.orderAction(
        group.map((o) => ({
          orderId: o.order.id,
          instrument: check.instrument,
          intent: o.order.intent,
          parentId: o.parentId ?? undefined,
        })),
        now,
      );
    } catch (error) {
      if (!(error instanceof VenueRefusedError)) throw error;
      await store.saveOrders(this.#ref, rejectAll(orders, error.message, now));
      return false;
    }
    if (!(await this.#leverage(group, check.instrument, now))) return false;
    // Written as sent before the signer sees it: from here on the order may exist on the venue.
    const submitted = orders.map((o) => applyOrderEvent(o, { type: 'submitted', at: now, sendBy: unsigned.expiresAt }));
    await store.saveOrders(this.#ref, submitted, now);
    const action = await this.#sign(submitted, () =>
      this.#deps.signer.signOrder(venueWallet(this.#deps, this.#ref), entry.mandateId, unsigned),
    );
    if (!action) return false;
    await this.#submit(submitted, action);
    return true;
  }

  /** Market, execution, pause and the risk engine; a refusal is recorded, not thrown. */
  async #check(wallet: EngineWallet, group: readonly StoredOrder[], now: Date): Promise<Check> {
    const entry = group[0];
    if (!entry) return { ok: false, reason: 'empty group' };
    const instrument = await this.#deps.instruments.get(entry.order.intent.market);
    if (!instrument) return { ok: false, reason: 'this market is not traded on the venue' };
    if (group.some((o) => o.order.execution !== 'native' || o.order.intent.market !== instrument.market)) {
      return { ok: false, reason: 'orders the engine watches itself come later' };
    }
    if (wallet.paused && !entry.order.intent.reduceOnly) return { ok: false, reason: 'the wallet is paused' };
    const refusals = await this.#refusals(wallet, group, instrument, now);
    if (refusals.length === 0) return { ok: true, instrument };
    const event: TradeEvent = { kind: 'risk-refused', orderId: entry.order.id, details: { refusals } };
    await this.#deps.store.recordEvents(this.#ref, scopeOf(this.#deps), [event]);
    return { ok: false, reason: `refused by the risk checks: ${refusals.join(', ')}` };
  }

  async #refusals(
    wallet: EngineWallet,
    group: readonly StoredOrder[],
    instrument: Instrument,
    now: Date,
  ): Promise<string[]> {
    const { venue, prices, store, limits } = this.#deps;
    const account = await venue.account(wallet.address);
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
      ordersLastMinute: await store.sentSince(this.#ref, scopeOf(this.#deps), new Date(now.getTime() - MINUTE_MS)),
      liquidationAfter: null,
    };
    const [entry, ...exits] = group.map((o) => o.order.intent);
    if (!entry) return [];
    const refusals = [...riskRefusals(entry, context, limits)];
    // The exits close what the entry opens.
    const after = addDecimals(held, signed(entry.size, entry.side));
    for (const exit of exits) refusals.push(...riskRefusals(exit, { ...context, position: after }, limits));
    return [...new Set(refusals)];
  }

  /** Sets the market's leverage before an entry that asks for it; false (group rejected) when it could not. */
  async #leverage(group: readonly StoredOrder[], instrument: Instrument, now: Date): Promise<boolean> {
    const entry = group[0];
    if (entry === undefined || entry.leverage === null || entry.order.intent.reduceOnly) return true;
    const { venue, signer, store } = this.#deps;
    const orders = group.map((o) => o.order);
    const unsigned = venue.leverageAction(instrument, entry.leverage, entry.crossMargin, now);
    const action = await this.#sign(orders, () =>
      signer.signOrder(venueWallet(this.#deps, this.#ref), entry.mandateId, unsigned),
    );
    if (!action) return false;
    let reason: string;
    try {
      const [outcome] = await venue.submit(action);
      if (outcome?.status !== 'rejected') return true;
      reason = outcome.reason;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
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

  async #submit(orders: readonly Order[], action: SignedVenueAction): Promise<void> {
    const { venue, store } = this.#deps;
    let outcomes: readonly SubmitOutcome[];
    try {
      outcomes = await venue.submit(action);
    } catch (error) {
      const at = this.#deps.now();
      if (error instanceof VenueRefusedError) {
        await store.saveOrders(this.#ref, rejectAll(orders, error.message, at));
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
    await store.saveOrders(this.#ref, answered);
  }

  /** Sends the cancels the user asked for; orders not sent yet are cancelled here. */
  async sendCancels(): Promise<boolean> {
    const { store, venue, instruments, signer } = this.#deps;
    const live = await store.liveOrders(this.#ref, scopeOf(this.#deps));
    const asked = live.filter((o) => o.cancelRequested);
    if (asked.length === 0) return false;
    const now = this.#deps.now();
    const unsent = asked.filter((o) => o.order.status === 'pending').map((o) => o.order);
    await store.saveOrders(
      this.#ref,
      unsent.map((o) => applyOrderEvent(o, { type: 'cancelled', at: now })),
    );
    const due = asked.filter((o) => {
      const last = this.#cancelSentAt.get(o.order.id);
      return CANCELLABLE.has(o.order.status) && (last === undefined || now.getTime() - last > CANCEL_AGAIN_MS);
    });
    const requests = [];
    for (const o of due) {
      const instrument = await instruments.get(o.order.intent.market);
      if (instrument) requests.push({ instrument, orderId: o.order.id });
    }
    if (requests.length === 0) return unsent.length > 0;
    for (const r of requests) this.#cancelSentAt.set(r.orderId, now.getTime());
    try {
      const unsigned = venue.cancelAction(requests, now);
      await venue.submit(await signer.signCancel(venueWallet(this.#deps, this.#ref), unsigned));
    } catch (error) {
      // The reconciliation settles what happened; the cancel is sent again later if still open.
      log.warn('cancel not sent', { walletId: this.#ref.walletId, error: errorText(error) });
    }
    return true;
  }
}
