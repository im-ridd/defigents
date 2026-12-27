import { DomainError } from '../errors.ts';
import type { DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';
import type { Instrument, OrderSide } from './instrument.ts';
import type { Order, OrderIntent, OrderType, TradeFill, VenueFeatures, VenueOrderView } from './order.ts';
import type { SwapCall } from './swap.ts';

/**
 * An order-book venue (ADR 0042): its markets, the actions to sign for orders and cancels, sending
 * the signed action and reading back orders, fills and the account. Adapters never sign: they give
 * the action as data, and the signer checks it, encodes it and signs it itself.
 */

export type VenueNetwork = 'mainnet' | 'testnet';

/** Which key signs: the wallet's own, or its trading key (it can trade, not withdraw). */
export type VenueKey = 'main' | 'trading';

export type VenuePurpose = 'venue-order' | 'venue-cancel';

/** An action for the signer, as the venue writes it (Hyperliquid: the L1 action before msgpack). */
export interface UnsignedVenueAction {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
  readonly purpose: VenuePurpose;
  readonly key: VenueKey;
  readonly action: Readonly<Record<string, unknown>>;
  /** Our orders it places or cancels, in the order the venue answers for them; empty for a setting. */
  readonly orderIds: readonly string[];
  /** The venue refuses it after this; null when it has no such field. */
  readonly expiresAt: Date | null;
  /** Without an expiry: an action the venue does not know after this never arrived. */
  readonly arrivesBy?: Date | undefined;
}

/**
 * An action as the signer signed it: the signer writes the action again from what it checked, and
 * picks the nonce itself (one counter per signing address), so a caller can never reuse one.
 */
export interface SignedVenueAction {
  readonly unsigned: UnsignedVenueAction;
  /** The action exactly as signed: what goes to the venue. */
  readonly action: Readonly<Record<string, unknown>>;
  /** The venue's nonce (Hyperliquid: milliseconds, unique per signer). */
  readonly nonce: number;
  /** As the signer returns it: `0x` r‖s‖v (EVM-style venues) or base58 (ed25519 venues). */
  readonly signature: string;
  /** The address that signed, when the venue wants it sent along. */
  readonly signer: string;
  /** The expiry as signed, in milliseconds; null when the action has none. */
  readonly expiresAfter: number | null;
}

export interface VenueOrderRequest {
  /** Our order id (a UUID): the client id comes from it. */
  readonly orderId: string;
  readonly instrument: Instrument;
  readonly intent: OrderIntent;
  /**
   * The entry this take profit or stop goes with, sent in the same action: the venue arms it once
   * the entry fills. Only the first order of an action can be an entry.
   */
  readonly parentId?: string | undefined;
  /** The leverage of an order that opens risk, for a venue that takes it with the order (Imperial). */
  readonly leverage?: number | null | undefined;
  /** The venue's id of the position the order closes, where it has one (Pacifica): it ends with it. */
  readonly positionId?: string | undefined;
  /** The engine keeps it for an exit of its own, and puts it back if it ends: it may be signed for days only. */
  readonly renewable?: boolean | undefined;
}

export interface VenueCancelRequest {
  readonly instrument: Instrument;
  readonly orderId: string;
  /** Some venues keep triggers, take profits and plain orders apart, and cancel each in its way. */
  readonly type: OrderType;
  /** It was sent in its entry's action (`VenueOrderRequest.parentId`). */
  readonly withEntry: boolean;
  /** The venue's id of the order, for a venue without ids of ours; null when it gave none yet. */
  readonly venueOrderId?: string | null | undefined;
}

/** One of our orders as far as we know it, to find it on the venue. */
export type OrderToFind = Pick<Order, 'id' | 'intent' | 'venueOrderId' | 'sendBy'> & {
  readonly sentAs?: string | null | undefined;
  /** Ids of the venue known to be of other orders of ours: where an order is told by what it is, never its own. */
  readonly taken?: ReadonlySet<string> | undefined;
};

/**
 * The venue's answer for one item of a sent action, in the order sent: an order resting or filled; a
 * take profit or stop `waiting` for its entry to fill (its venue id comes later, with the open
 * orders); a cancel or a setting `done`; refused alone; or `unknown`, when the venue itself cannot say
 * whether the item went through, and the order is looked up.
 */
export type SubmitOutcome =
  | { readonly status: 'open' | 'filled'; readonly venueOrderId: string }
  | { readonly status: 'waiting' | 'done' | 'unknown' }
  | { readonly status: 'rejected'; readonly reason: string };

/** Where a trailing stop the venue moves by itself is now; both null until it starts to follow. */
export interface TrailView {
  /** It closes when the price gets here. */
  readonly level: DecimalString | null;
  /** The best price it has seen. */
  readonly best: DecimalString | null;
}

export interface OpenVenueOrder extends VenueOrderView {
  readonly market: AssetId;
  readonly side: OrderSide;
  /** Our order id, read from its client id; undefined when it has none of that shape (not placed by us). */
  readonly orderId: string | undefined;
  /** The id it was signed with (`Order.sentAs`), where the venue tells it. */
  readonly sentAs?: string | undefined;
  readonly size: DecimalString;
  readonly remaining: DecimalString;
  readonly price: DecimalString;
  readonly reduceOnly: boolean;
  /** When the venue took it, where it says so. */
  readonly placedAt?: Date | undefined;
  /** Only for a trailing stop. */
  readonly trail?: TrailView | undefined;
}

/** `trade` for an order's fill; a liquidation or an auto-deleveraging is the venue's own doing. */
export type FillKind = 'trade' | 'liquidation' | 'adl';

export interface VenueFillRecord extends TradeFill {
  readonly orderId: string | undefined;
  /** As on an open order. */
  readonly sentAs?: string | undefined;
  readonly venueOrderId: string;
  readonly kind: FillKind;
  /** Profit or loss the venue booked on the part of the position this fill closed. */
  readonly closedPnl: DecimalString;
}

/** A funding payment on a position: positive received, negative paid, in the quote currency. */
export interface FundingPayment {
  readonly market: AssetId;
  readonly at: Date;
  readonly amount: DecimalString;
  readonly rate: DecimalString;
  /** Signed size of the position paid on. */
  readonly size: DecimalString;
}

export interface VenuePositionRecord {
  readonly market: AssetId;
  /** Signed: positive long, negative short. */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString | null;
  readonly liquidationPrice: DecimalString | null;
  readonly leverage: number;
  /** The venue's id of this position, new each time one opens, where it has one. */
  readonly id?: string | undefined;
}

export interface VenueAccountState {
  /** Account value in the quote currency (margin plus open profit). */
  readonly equity: DecimalString;
  /** What can be withdrawn now. */
  readonly withdrawable: DecimalString;
  readonly positions: readonly VenuePositionRecord[];
}

export interface VenueAdapter extends Provider {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
  readonly features: VenueFeatures;
  instruments(): Promise<readonly Instrument[]>;
  /**
   * The actions that place these orders, without calling anyone: one for all of them, or one each
   * where the venue takes a single order at a time (an entry always goes with its exits). An order
   * the venue cannot hold natively (`chooseExecution`), or take profits and stops not shaped as
   * children of the first order, are a `VenueRefusedError` with `unsupported`.
   */
  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[];
  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[];
  /**
   * The actions that set a market's leverage, isolated unless `cross`, before an order that opens
   * risk there; signed like an order (inside the order's mandate). None when the account already has
   * them, on a venue that lets it be read.
   */
  leverageActions(
    account: string,
    market: { readonly instrument: Instrument; readonly leverage: number; readonly cross: boolean },
    now: Date,
  ): Promise<readonly UnsignedVenueAction[]>;
  /**
   * The ids its orders are known by from their signature on, in the order of `orderIds`: only where the
   * signer picks them (Arch). Written before the action is sent, they tell what became of it.
   */
  sentAs?(signed: SignedVenueAction): readonly string[];
  /**
   * Sends an action signed for the account. A refusal of the whole action is a `VenueRefusedError`;
   * an outage or a timeout is any other error, and then the outcome is unknown: look the orders up
   * by client id.
   */
  submit(account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]>;
  /** What became of one of our orders; null when the venue does not know it. */
  findOrder(account: string, order: OrderToFind): Promise<VenueOrderView | null>;
  openOrders(account: string): Promise<readonly OpenVenueOrder[]>;
  /** Fills at or after `since`, oldest first. */
  fills(account: string, since: Date): Promise<readonly VenueFillRecord[]>;
  /** Funding payments at or after `since`, oldest first. */
  funding(account: string, since: Date): Promise<readonly FundingPayment[]>;
  account(account: string): Promise<VenueAccountState>;
  /** The mark of every listed market, read now: to price a ticket, not for the risk engine (it streams). */
  marks(): Promise<readonly MarketTick[]>;
}

export type VenueRefusal = 'unsupported' | 'rejected' | 'insufficient-margin' | 'rate-limited';

/** An action the venue will not take as asked, unlike an outage (then the outcome is unknown). */
export class VenueRefusedError extends DomainError {
  readonly code = 'VENUE_REFUSED';
  readonly reason: VenueRefusal;

  constructor(reason: VenueRefusal, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

/** A signature as its venue wants it: `r`, `s`, `v` (Hyperliquid) or base58 (Pacifica). */
export type VenueSignature = { readonly r: string; readonly s: string; readonly v: number } | string;

/**
 * An account action the signer signed (Agents 3-5): a trading key's approval or a withdrawal to the
 * wallet itself. Sent as signed; the adapter never builds or changes it.
 */
export interface SignedAccountAction {
  /** The wallet's account on the venue: some venues want it named next to the action (Pacifica). */
  readonly account: string;
  readonly action: Readonly<Record<string, unknown>>;
  readonly nonce: number;
  readonly signature: VenueSignature;
  /** Milliseconds; null when the action has no expiry. */
  readonly expiresAfter: number | null;
}

/** The trading keys of an account where they all expire and each change of them has a number (Arch). */
export interface VenueKeyBook {
  /** The number of the last change. */
  readonly nonce: number;
  /** The expired ones too, while the venue lists them. */
  readonly keys: readonly { readonly address: string; readonly validUntil: Date }[];
}

/** A key the venue lets trade for the account (Hyperliquid: an API wallet). */
export interface VenueTradingKey {
  readonly name: string;
  /** Lowercase where the case does not count. */
  readonly address: string;
  /** Null when the venue gives no expiry. */
  readonly validUntil: Date | null;
}

export interface VenuePositionView {
  readonly market: AssetId;
  readonly side: 'long' | 'short';
  /** Coins, positive. */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString | null;
  /** In the quote currency. */
  readonly value: DecimalString;
  readonly unrealizedPnl: DecimalString;
  readonly leverage: number | null;
  readonly liquidationPrice: DecimalString | null;
}

/** An account as the user sees it: what it holds, what can leave, and who may trade for it. */
export interface VenueAccountOverview {
  /** Margin account value in the quote currency (margin plus open profit). */
  readonly equity: DecimalString;
  readonly withdrawable: DecimalString;
  readonly marginUsed: DecimalString;
  /** Quote currency held outside the margin account (Hyperliquid: spot USDC). */
  readonly spotQuote: DecimalString;
  readonly positions: readonly VenuePositionView[];
  /** Null where the venue tells them only to the account itself (Pacifica). */
  readonly tradingKeys: readonly VenueTradingKey[] | null;
}

/** What an account was worth at one moment, in the quote currency: margin, open profit and spot. */
export interface VenueValuePoint {
  readonly at: Date;
  readonly value: DecimalString;
}

/** USDC a venue credited to an account from a deposit. */
export interface VenueCredit {
  readonly at: Date;
  readonly amount: DecimalString;
}

/** The account side of a venue (Agents 3-5): reading it, and sending what the signer signed for it. */
export interface VenueAccounts extends Provider {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
  overview(account: string): Promise<VenueAccountOverview>;
  /**
   * The account's whole value over about the last month as the venue keeps it, oldest first (Agents
   * 3-10f): the wallet's chart gets the time before its own hourly readings from here.
   */
  valueHistory(account: string): Promise<readonly VenueValuePoint[]>;
  /** The deposits credited to the account from `since` on, oldest first (ADR 0052). */
  deposits(account: string, since: Date): Promise<readonly VenueCredit[]>;
  /**
   * Sends a signed account action. A refusal is a `VenueRefusedError` (`rejected`, with the venue's
   * reason); an outage or a timeout is any other error, and then the outcome is unknown.
   */
  submitAccountAction(signed: SignedAccountAction): Promise<void>;
}

/** How USDC reaches an account on a venue, and comes back from it. */
export interface VenueDepositRoute {
  /** A plain transfer to `bridge`, or a call to the venue's program at `bridge` (`VenueCalls`). */
  readonly method: 'transfer' | 'program';
  readonly chain: ChainId;
  readonly asset: AssetId;
  readonly bridge: string;
  /** In base units of the asset: less than this the venue keeps, or does not credit. */
  readonly minimum: bigint;
  readonly decimals: number;
}

/**
 * What a wallet does on a venue with a transaction of its own on the venue's chain: USDC in, USDC
 * out, and the key that may trade for it (null takes it away).
 */
export type VenueMoveRequest =
  | { readonly kind: 'deposit' | 'withdraw'; readonly amount: bigint }
  | { readonly kind: 'trading-key'; readonly address: string | null };

/**
 * A venue reached through its own program (`VenueDepositRoute.method`), not with a transfer to an
 * address. The call is only data: the chain's adapter makes the transaction, the signer checks it.
 */
export interface VenueCalls {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
  /**
   * The call for `account`, amounts in base units of the route's asset; it may read the chain first.
   * What the venue cannot do is a `VenueRefusedError`.
   */
  call(account: string, move: VenueMoveRequest): Promise<SwapCall>;
}

/** A market's price as it streams in: the mid of the book, or the venue's mark. */
export interface MarketTick {
  readonly market: AssetId;
  readonly kind: 'mid' | 'mark';
  readonly price: DecimalString;
  readonly at: Date;
}

export interface MarketListener {
  /** The markets read now; asked again on each connection. */
  markets(): readonly AssetId[];
  /** Prices as they come, only of those markets. */
  ticks(batch: readonly MarketTick[]): void;
  /** `up` after each (re)connection: time to take a REST snapshot and reconcile. */
  connection(state: 'up' | 'down', at: Date): void;
}

/** A venue's price stream: always open, reconnecting by itself, until it is stopped. */
export interface MarketStream extends Provider {
  readonly venue: ChainId;
  /** Starts listening; the function returned stops it. */
  listen(listener: MarketListener): () => void;
}

/** A price older than `maxAgeMs` is stale: no new risk on it, exits read the price by REST. */
export function isFresh(tick: Pick<MarketTick, 'at'> | undefined, now: Date, maxAgeMs: number): boolean {
  return tick !== undefined && now.getTime() - tick.at.getTime() <= maxAgeMs;
}
