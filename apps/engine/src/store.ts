import type {
  AssetId,
  ChainId,
  FundingPayment,
  LiquidationAlert,
  LiquidationGuard,
  ManagedState,
  MissedStopAlert,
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
  /** Lowercase; null when it has none. */
  readonly evmAddress: string | null;
  /** Base58, as it is; null when it has none. */
  readonly solanaAddress: string | null;
  /** Its account on Arch (hex); null until it is enabled there. */
  readonly archAddress: string | null;
  readonly paused: boolean;
}

/** Who asked for an order: the user (with the exits the engine keeps for them), a flatten, the guard, a live bot. */
export type OrderOrigin = 'user' | 'flatten' | 'guard' | 'bot';

/** An order with what the engine needs besides its life (`core`'s `Order`). */
export interface StoredOrder {
  readonly order: Order;
  readonly origin: OrderOrigin;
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
  /** The order it takes the place of, at another price (ADR 0053). */
  readonly replaces: string | null;
  /** A managed exit's memory; null until it has some. */
  readonly engineState: ManagedState | null;
  /** The live bot that placed it (origin `bot`). */
  readonly botId: string | null;
}

/**
 * An order the engine places: a stop or close for a managed exit, a flatten's or the guard's close,
 * a live bot's entry with its exits, or its close.
 */
export interface EngineOrder {
  readonly order: Order;
  /** The order it waits for or works for: a managed exit's, or a bot's entry; null otherwise. */
  readonly managedBy: string | null;
  readonly origin: OrderOrigin;
  /** When the engine saw the condition. */
  readonly triggeredAt: Date;
  /** A bot's exit sent with its entry, in the same action. */
  readonly parentId?: string | null;
  /** Set on the market before an entry. */
  readonly leverage?: number | null;
  /** The bot's mandate, for its entry and what goes with it. */
  readonly mandateId?: string | null;
  readonly botId?: string | null;
}

/** When an order left and when the venue answered (the send latency). */
export interface SendTimes {
  readonly submittedAt?: Date | undefined;
  readonly answeredAt?: Date | undefined;
}

export type TradeEventKind =
  | 'foreign-order'
  | 'foreign-fill'
  | 'order-corrected'
  | 'order-conflict'
  | 'order-unanswered'
  | 'risk-refused'
  | 'signer-refused';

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

/** An order sent that nobody can say anything about: the venue neither answered nor lists it. */
export interface UnansweredOrder {
  readonly order: Order;
  /** The market's name for people: `BTC`. */
  readonly symbol: string;
  readonly venueName: string;
}

/** A flatten the engine is carrying out (Agents 3-7b). */
export interface FlattenRequest {
  readonly id: string;
  readonly requestedAt: Date;
  /** Closing orders placed so far. */
  readonly closes: number;
  /** Positions found to close. */
  readonly positions: number;
}

export interface FlattenEnd {
  readonly status: 'done' | 'failed';
  readonly reason: string | null;
  readonly closes: number;
  readonly positions: number;
  readonly venueName: string;
}

/** What the liquidation guard reads each round. */
export interface GuardView {
  readonly guard: LiquidationGuard;
  /** A flatten is open: it closes everything anyway. */
  readonly flattening: boolean;
  readonly positions: readonly VenuePositionRecord[];
  /** When the guard last placed a reduction, per market. */
  readonly lastReduceAt: ReadonlyMap<AssetId, Date>;
  /** Markets with a reduction still live. */
  readonly reducing: ReadonlySet<AssetId>;
}

/** A liquidation alert without the wallet's name: the store adds it. */
export type LiquidationNotice = Omit<LiquidationAlert['data'], 'wallet'>;

/** A stop that closed nothing, without the wallet's name; told once per stop, and once more when a close fails too. */
/** A trading key that could not be renewed. */
export interface KeyNotice {
  readonly venueName: string;
  readonly validUntil: Date;
  readonly reason: string;
}

export interface MissedStopNotice extends Omit<MissedStopAlert['data'], 'wallet'> {
  readonly stopId: string;
}

/** What the venue's orders and trades are told by. */
export interface SeenIds {
  /** Ours. */
  readonly ids: readonly string[];
  /** The venue's, and those the orders were signed with (`Order.sentAs`). */
  readonly venueOrderIds: readonly string[];
  /** Trades that carry neither: the ones stored already have their order. */
  readonly fillIds: readonly string[];
}

export interface EngineStore {
  /** Undefined when the wallet is gone or cannot trade (pending, no address). */
  wallet(ref: WalletRef): Promise<EngineWallet | undefined>;
  /** Orders not final yet, oldest first. */
  liveOrders(ref: WalletRef, scope: VenueScope): Promise<StoredOrder[]>;
  ordersByIds(ref: WalletRef, ids: readonly string[]): Promise<StoredOrder[]>;
  /** Which of these are of our orders. */
  knownOrders(ref: WalletRef, scope: VenueScope, seen: SeenIds): Promise<OurOrders>;
  cursors(ref: WalletRef, scope: VenueScope): Promise<Cursors>;
  /** Orders sent since then, on any venue: the platform's rate is the wallet's, as the signer counts it. */
  sentSince(ref: WalletRef, since: Date): Promise<number>;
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
  /**
   * An order may be on the venue without us knowing: records it, pauses the wallet and alerts the
   * members, in one transaction and once per order.
   */
  unansweredOrder(ref: WalletRef, scope: VenueScope, unanswered: UnansweredOrder): Promise<void>;
  /** Records the longer life of a trading key. */
  keyRenewed(ref: WalletRef, scope: VenueScope, key: { readonly address: string }): Promise<void>;
  /** Tells the members that a trading key could not be renewed, once a day at most. */
  keyNotRenewed(ref: WalletRef, scope: VenueScope, notice: KeyNotice): Promise<void>;
  /** The open flatten of the wallet on this venue, if any. */
  openFlatten(ref: WalletRef, scope: VenueScope): Promise<FlattenRequest | undefined>;
  saveFlattenProgress(
    ref: WalletRef,
    id: string,
    progress: Pick<FlattenRequest, 'closes' | 'positions'>,
  ): Promise<void>;
  /** Ends a flatten and tells the members how (not when there was nothing to close), in one transaction. */
  finishFlatten(ref: WalletRef, id: string, end: FlattenEnd): Promise<void>;
  guardView(ref: WalletRef, scope: VenueScope): Promise<GuardView>;
  /** Warns the members that a position nears liquidation (at most every half hour per market). */
  liquidationNear(ref: WalletRef, notice: LiquidationNotice): Promise<void>;
  /** Writes the guard's reduction and tells the members, in one transaction. */
  guardReduce(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: LiquidationNotice): Promise<void>;
  /** Writes the close of a position its stop left open and tells the members, in one transaction. */
  missedStop(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: MissedStopNotice): Promise<void>;
}
