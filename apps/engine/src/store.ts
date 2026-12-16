import type {
  ChainId,
  FundingPayment,
  ManagedState,
  Order,
  OurOrders,
  OwnedFill,
  VenueNetwork,
  VenuePositionRecord,
} from '@defigents/core';

/**
 * What the engine keeps in the database (ADR 0042): orders, fills, positions, funding and what it
 * noticed. Always inside the wallet's workspace (`withTenant`): the engine is the app role, like
 * the worker.
 */

export interface WalletRef {
  readonly tenantId: string;
  readonly walletId: string;
}

/** A venue on a network, as the engine serves it. */
export interface VenueScope {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
}

export interface EngineWallet extends WalletRef {
  /** The name the user gave it, for alerts. */
  readonly name: string;
  /** Lowercase EVM address: the venue account. */
  readonly address: string;
  readonly paused: boolean;
}

/** An order with what the engine needs besides its life (`core`'s `Order`). */
export interface StoredOrder {
  readonly order: Order;
  /** The entry a take profit or stop goes with (same action). */
  readonly parentId: string | null;
  readonly mandateId: string | null;
  /** Set on the market before an order that opens risk. */
  readonly leverage: number | null;
  readonly crossMargin: boolean;
  readonly cancelRequested: boolean;
  readonly submittedAt: Date | null;
  /** The order it waits for (an entry) or belongs to (a managed exit): `managed_by`. */
  readonly managedBy: string | null;
  /** A managed exit's memory; null until it has some. */
  readonly engineState: ManagedState | null;
}

/** A stop or close the engine places for a managed exit. */
export interface EngineOrder {
  readonly order: Order;
  readonly managedBy: string;
  /** When the engine saw the condition. */
  readonly triggeredAt: Date;
}

/** When an order left and when the venue answered (the send latency). */
export interface SendTimes {
  readonly submittedAt?: Date | undefined;
  readonly answeredAt?: Date | undefined;
}

export type TradeEventKind =
  'foreign-order' | 'foreign-fill' | 'order-corrected' | 'order-conflict' | 'risk-refused' | 'signer-refused';

export interface TradeEvent {
  readonly kind: TradeEventKind;
  readonly orderId: string | null;
  readonly details: Readonly<Record<string, unknown>>;
  /** Recorded once: the same key (a venue order id, a fill id) is not recorded again. */
  readonly once?: string | undefined;
}

export interface ReconcileWrite {
  /** Orders whose state changed. */
  readonly orders: readonly Order[];
  readonly fills: readonly OwnedFill[];
  /** The venue's positions now; they replace the ones stored. */
  readonly positions: readonly VenuePositionRecord[];
  readonly funding: readonly FundingPayment[];
  readonly events: readonly TradeEvent[];
}

export interface Cursors {
  readonly lastFillAt: Date | undefined;
  readonly lastFundingAt: Date | undefined;
  readonly positions: number;
}

export interface ForeignActivity {
  readonly events: readonly TradeEvent[];
  readonly orders: number;
  readonly trades: number;
  readonly venueName: string;
}

export interface EngineStore {
  /** Undefined when the wallet is gone or cannot trade (pending, no EVM address). */
  wallet(ref: WalletRef): Promise<EngineWallet | undefined>;
  /** Orders not final yet, oldest first. */
  liveOrders(ref: WalletRef, scope: VenueScope): Promise<StoredOrder[]>;
  ordersByIds(ref: WalletRef, ids: readonly string[]): Promise<StoredOrder[]>;
  /** Which of these ids and venue order ids are of our orders. */
  knownOrders(
    ref: WalletRef,
    scope: VenueScope,
    ids: readonly string[],
    venueOrderIds: readonly string[],
  ): Promise<OurOrders>;
  cursors(ref: WalletRef, scope: VenueScope): Promise<Cursors>;
  /** Orders sent in the minute before `now` (the risk engine's rate). */
  sentSince(ref: WalletRef, scope: VenueScope, since: Date): Promise<number>;
  /** New states of orders; the times are set on those that just left or were answered. */
  saveOrders(ref: WalletRef, orders: readonly Order[], times?: SendTimes): Promise<void>;
  /** Orders the engine places itself, as `pending`: the sender sends them. */
  addOrders(ref: WalletRef, scope: VenueScope, orders: readonly EngineOrder[]): Promise<void>;
  saveManagedState(ref: WalletRef, orderId: string, state: ManagedState): Promise<void>;
  /** Asks for these orders to be cancelled (the sender sends the cancels). */
  requestCancels(ref: WalletRef, orderIds: readonly string[]): Promise<void>;
  /** Every order, live or not, that waits for or belongs to one of these. */
  managedOrders(ref: WalletRef, managerIds: readonly string[]): Promise<StoredOrder[]>;
  /** The venue's positions as the last reconciliation stored them. */
  positions(ref: WalletRef, scope: VenueScope): Promise<VenuePositionRecord[]>;
  saveReconciliation(ref: WalletRef, scope: VenueScope, write: ReconcileWrite): Promise<void>;
  recordEvents(ref: WalletRef, scope: VenueScope, events: readonly TradeEvent[]): Promise<void>;
  /**
   * Someone else trades with the wallet: records what was seen, pauses the wallet and alerts the
   * members, in one transaction. Nothing is told twice for the same orders and trades.
   */
  foreignActivity(ref: WalletRef, scope: VenueScope, activity: ForeignActivity): Promise<void>;
}
