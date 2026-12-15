import { DomainError } from '../errors.ts';
import type { DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';
import type { Instrument, OrderSide } from './instrument.ts';
import type { OrderIntent, TradeFill, VenueFeatures, VenueOrderView } from './order.ts';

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
  /** The venue refuses it after this; null when it has no such field. */
  readonly expiresAt: Date | null;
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
}

export interface VenueOrderRequest {
  /** Our order id (a UUID): the client id comes from it. */
  readonly orderId: string;
  readonly instrument: Instrument;
  readonly intent: OrderIntent;
}

export interface VenueCancelRequest {
  readonly instrument: Instrument;
  readonly orderId: string;
}

/** The venue's answer for one order of a sent action, in the order sent. */
export type SubmitOutcome =
  | { readonly status: 'open' | 'filled'; readonly venueOrderId: string }
  | { readonly status: 'rejected'; readonly reason: string };

export interface OpenVenueOrder extends VenueOrderView {
  readonly market: AssetId;
  readonly side: OrderSide;
  /** Our order id, read from its client id; undefined when it has none of that shape (not placed by us). */
  readonly orderId: string | undefined;
  readonly size: DecimalString;
  readonly remaining: DecimalString;
  readonly price: DecimalString;
  readonly reduceOnly: boolean;
}

export interface VenueFillRecord extends TradeFill {
  readonly orderId: string | undefined;
  readonly venueOrderId: string;
}

export interface VenuePositionRecord {
  readonly market: AssetId;
  /** Signed: positive long, negative short. */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString;
  readonly liquidationPrice: DecimalString | null;
  readonly leverage: number;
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
   * The action that places these orders, without calling anyone. An order the venue cannot hold
   * natively (`chooseExecution`) is a `VenueRefusedError` with `unsupported`.
   */
  orderAction(orders: readonly VenueOrderRequest[], now: Date): UnsignedVenueAction;
  cancelAction(cancels: readonly VenueCancelRequest[], now: Date): UnsignedVenueAction;
  /**
   * Sends a signed action. A refusal of the whole action is a `VenueRefusedError`; an outage or a
   * timeout is any other error, and then the outcome is unknown: look the orders up by client id.
   */
  submit(signed: SignedVenueAction): Promise<readonly SubmitOutcome[]>;
  /** One of our orders by its id; null when the venue does not know it. */
  orderById(account: string, orderId: string): Promise<VenueOrderView | null>;
  openOrders(account: string): Promise<readonly OpenVenueOrder[]>;
  /** Fills at or after `since`, oldest first. */
  fills(account: string, since: Date): Promise<readonly VenueFillRecord[]>;
  account(account: string): Promise<VenueAccountState>;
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
