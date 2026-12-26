import {
  type AssetId,
  chooseExecution,
  clientIdOf,
  decimal,
  HYPERLIQUID,
  hyperliquidPriceRule,
  lotOfDecimals,
  orderIdOf,
  VenueRefusedError,
  type ChainId,
  type FillKind,
  type FundingPayment,
  type Instrument,
  type MarketTick,
  type OpenVenueOrder,
  type OrderToFind,
  type OrderType,
  type SignedVenueAction,
  type SubmitOutcome,
  type UnsignedVenueAction,
  type VenueAccountState,
  type VenueAdapter,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueFillRecord,
  type VenueNetwork,
  type VenueOrderRequest,
  type VenueOrderView,
  type VenueRefusal,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';
import { assetOf, isPerpCoin, positionsOf } from './adapters.ts';
import type { HyperliquidApi, RawAccountFill, RawFunding, RawOpenOrder, RawOrderStatus } from './api.ts';
import type { HyperliquidExchange } from './exchange.ts';
import { FIRED, trailingAction, TrailingLookup, trailingOutcome, trailOf } from './trailing.ts';

/**
 * Hyperliquid as an order-book venue (ADR 0042, Agents 3-6a): its perp markets, the order and cancel
 * actions for the signer (the venue's own wire format), sending what the signer signed and reading
 * back orders, fills, funding and the account. It never signs.
 */

/** Its TWAP is not used here. */
export const HYPERLIQUID_FEATURES: VenueFeatures = {
  postOnly: true,
  reduceOnly: true,
  triggers: true,
  trailing: { share: true },
  twap: false,
  clientIds: true,
  scheduledCancel: true,
  subAccounts: true,
  tradingKeys: true,
  testnet: true,
  stableIds: true,
  endsExits: true,
  provenLookup: true,
  sureStops: true,
  stopMovesPerHour: null,
  exactSizes: true,
};

/** The venue refuses an order worth less than 10 USDC. */
const MIN_NOTIONAL = decimal('10');
/** A signed action is refused after this: a send without an answer is settled within it. */
const SEND_WINDOW_MS = 20_000;
/** The venue gives at most 2000 fills and 500 funding payments per page. */
const FILLS_PAGE = 2000;
const FUNDING_PAGE = 500;
const MAX_PAGES = 5;

export interface HyperliquidVenueOptions {
  /** Adapter id, e.g. `hyperliquid-venue-mainnet`. */
  readonly id: string;
  readonly network: VenueNetwork;
  /** Both made for the same network. */
  readonly api: HyperliquidApi;
  readonly exchange: HyperliquidExchange;
}

type Tif = 'Gtc' | 'Ioc' | 'Alo';
type WireType = { limit: { tif: Tif } } | { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } };

interface WireOrder {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t: WireType;
  c: string;
}

const TIF: Readonly<Record<'gtc' | 'ioc' | 'post-only', Tif>> = { gtc: 'Gtc', ioc: 'Ioc', 'post-only': 'Alo' };

function unsupported(message: string): VenueRefusedError {
  return new VenueRefusedError('unsupported', message);
}

/** The price and type of an order as the venue writes them. */
function wireType(type: OrderType): { price: string; type: WireType } {
  switch (type.kind) {
    case 'limit':
      return { price: type.price, type: { limit: { tif: TIF[type.timeInForce] } } };
    case 'market':
      // A venue market order is an IOC limit at the worst price accepted.
      return { price: type.worstPrice, type: { limit: { tif: 'Ioc' } } };
    case 'trigger':
      return {
        price: type.worstPrice,
        type: {
          trigger: { isMarket: true, triggerPx: type.triggerPrice, tpsl: type.trigger === 'take-profit' ? 'tp' : 'sl' },
        },
      };
    case 'trailing':
    case 'breakeven':
    case 'time-exit':
    case 'twap':
      throw unsupported(`${type.kind} is not held by Hyperliquid`);
  }
}

function assetIndex(instrument: Instrument): number {
  const index = Number(instrument.venueRef);
  if (instrument.venue !== HYPERLIQUID || !Number.isSafeInteger(index) || index < 0) {
    throw unsupported(`not a Hyperliquid perp market: ${instrument.market}`);
  }
  return index;
}

function checked({ intent, instrument }: VenueOrderRequest): void {
  if (intent.market !== instrument.market) throw unsupported('the order and its market do not match');
  if (chooseExecution(intent.type, intent.reduceOnly, HYPERLIQUID_FEATURES) !== 'native') {
    throw unsupported(`${intent.type.kind} is not held by Hyperliquid`);
  }
}

function wireOrder(request: VenueOrderRequest): WireOrder {
  const { intent, instrument } = request;
  checked(request);
  const { price, type } = wireType(intent.type);
  return {
    a: assetIndex(instrument),
    b: intent.side === 'buy',
    p: price,
    s: intent.size,
    r: intent.reduceOnly,
    t: type,
    c: clientIdOf(request.orderId),
  };
}

/**
 * `na` for orders on their own; `normalTpsl` for an entry (first) with its take profit and stop,
 * which must be reduce-only triggers naming it as their parent.
 */
function groupingOf(orders: readonly VenueOrderRequest[]): 'na' | 'normalTpsl' {
  const children = orders.filter((o) => o.parentId !== undefined);
  if (children.length === 0) return 'na';
  const [entry, ...rest] = orders;
  const childOk = (o: VenueOrderRequest): boolean =>
    o.parentId === entry?.orderId && o.intent.reduceOnly && o.intent.type.kind === 'trigger';
  if (entry === undefined || entry.parentId !== undefined || rest.length === 0 || !rest.every(childOk)) {
    throw unsupported('take profits and stops go after their entry, as reduce-only triggers');
  }
  return 'normalTpsl';
}

/** `0x` r‖s‖v (65 bytes) as the parts the venue wants. */
function signatureParts(signature: string): { r: string; s: string; v: number } {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw unsupported('not an EVM signature');
  return {
    r: `0x${signature.slice(2, 66)}`,
    s: `0x${signature.slice(66, 130)}`,
    v: Number.parseInt(signature.slice(130), 16),
  };
}

function refusalOf(message: string): VenueRefusal {
  const text = message.toLowerCase();
  if (text.includes('margin')) return 'insufficient-margin';
  if (text.includes('rate limit') || text.includes('too many')) return 'rate-limited';
  return 'rejected';
}

const placed = z.object({ oid: z.number().int().nonnegative() });
/** One item of an accepted action's answer. */
const StatusSchema = z.union([
  z.enum(['success', 'waitingForFill', 'waitingForTrigger']),
  z.object({ resting: placed }),
  z.object({ filled: placed }),
  z.object({ error: z.string() }),
]);
/** Orders and cancels answer with a status per item; leverage and other settings without any. */
const AnswerSchema = z.object({ data: z.object({ statuses: z.array(StatusSchema) }).nullish() });

function outcomeOf(status: z.infer<typeof StatusSchema>): SubmitOutcome {
  if (status === 'success') return { status: 'done' };
  if (typeof status === 'string') return { status: 'waiting' };
  if ('resting' in status) return { status: 'open', venueOrderId: String(status.resting.oid) };
  if ('filled' in status) return { status: 'filled', venueOrderId: String(status.filled.oid) };
  return { status: 'rejected', reason: status.error.slice(0, 300) };
}

function outcomesOf(response: unknown, service: string): SubmitOutcome[] {
  const trailing = trailingOutcome(response);
  if (trailing !== undefined) return [trailing];
  const parsed = AnswerSchema.safeParse(response);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', 'exchange statuses');
  const statuses = parsed.data.data?.statuses;
  return statuses === undefined ? [{ status: 'done' }] : statuses.map(outcomeOf);
}

/** The venue's many order states, as ours. */
function viewOf(raw: RawOrderStatus): VenueOrderView | null {
  if (raw.status === 'unknownOid') return null;
  const { status } = raw.order;
  const venueOrderId = String(raw.order.order.oid);
  if (status === 'open' || status === 'triggered') return { venueOrderId, status: 'open', reason: null };
  if (status === 'filled') return { venueOrderId, status: 'filled', reason: null };
  if (/rejected$/i.test(status)) return { venueOrderId, status: 'rejected', reason: status };
  return { venueOrderId, status: 'cancelled', reason: status === 'canceled' ? null : status };
}

function side(raw: 'A' | 'B'): 'buy' | 'sell' {
  return raw === 'B' ? 'buy' : 'sell';
}

function openOrderOf(raw: RawOpenOrder): OpenVenueOrder | undefined {
  const market = isPerpCoin(raw.coin) ? assetOf(raw.coin) : undefined;
  if (!market) return undefined;
  return {
    venueOrderId: String(raw.oid),
    status: 'open',
    reason: null,
    market,
    side: side(raw.side),
    orderId: raw.cloid ? orderIdOf(raw.cloid) : undefined,
    size: raw.origSz,
    remaining: raw.sz,
    price: raw.limitPx,
    reduceOnly: raw.reduceOnly === true,
    placedAt: new Date(raw.timestamp),
    trail: trailOf(raw),
  };
}

const marketOfCoin = (coin: string): AssetId | undefined => (isPerpCoin(coin) ? assetOf(coin) : undefined);

function fillKind(raw: RawAccountFill, account: string): FillKind {
  if (raw.liquidation?.liquidatedUser?.toLowerCase() === account) return 'liquidation';
  if (raw.dir.toLowerCase().includes('deleverag')) return 'adl';
  return 'trade';
}

function fillOf(raw: RawAccountFill, account: string): VenueFillRecord | undefined {
  const market = isPerpCoin(raw.coin) ? assetOf(raw.coin) : undefined;
  if (!market) return undefined;
  return {
    id: String(raw.tid),
    market,
    side: side(raw.side),
    size: raw.sz,
    price: raw.px,
    fee: raw.fee,
    at: new Date(raw.time),
    orderId: raw.cloid ? orderIdOf(raw.cloid) : undefined,
    venueOrderId: String(raw.oid),
    kind: fillKind(raw, account),
    closedPnl: raw.closedPnl,
  };
}

function fundingOf(raw: RawFunding): FundingPayment | undefined {
  const { delta } = raw;
  if (delta.type !== 'funding' || delta.coin === undefined) return undefined;
  const market = isPerpCoin(delta.coin) ? assetOf(delta.coin) : undefined;
  if (!market || delta.usdc === undefined || delta.fundingRate === undefined || delta.szi === undefined)
    return undefined;
  return { market, at: new Date(raw.time), amount: delta.usdc, rate: delta.fundingRate, size: delta.szi };
}

/** Every page from `since`: each next page starts after the last item read; the same item never twice. */
async function pages<T>(
  read: (startTime: number) => Promise<T[]>,
  timeOf: (item: T) => number,
  idOf: (item: T) => string,
  since: Date,
  pageSize: number,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let start = since.getTime();
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await read(start);
    for (const item of batch) {
      if (seen.has(idOf(item))) continue;
      seen.add(idOf(item));
      items.push(item);
    }
    const last = batch.at(-1);
    if (batch.length < pageSize || last === undefined) break;
    // Items of the same millisecond may straddle pages: start again from it, the ids dedupe.
    start = timeOf(last);
  }
  return items.sort((a, b) => timeOf(a) - timeOf(b));
}

export class HyperliquidVenue implements VenueAdapter {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly network: VenueNetwork;
  readonly features = HYPERLIQUID_FEATURES;
  readonly #api: HyperliquidApi;
  readonly #exchange: HyperliquidExchange;
  readonly #trailing: TrailingLookup;

  constructor(options: HyperliquidVenueOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
    this.#exchange = options.exchange;
    this.#trailing = new TrailingLookup(options.api, marketOfCoin);
  }

  async instruments(): Promise<readonly Instrument[]> {
    const meta = await this.#api.meta();
    return meta.universe.flatMap((asset, index): Instrument[] => {
      const market = asset.isDelisted === true ? undefined : assetOf(asset.name);
      if (!market) return [];
      return [
        {
          venue: this.venue,
          market,
          symbol: asset.name,
          venueRef: String(index),
          kind: 'perp',
          lot: lotOfDecimals(asset.szDecimals),
          price: hyperliquidPriceRule('perp', asset.szDecimals),
          minNotional: MIN_NOTIONAL,
          maxLeverage: asset.maxLeverage,
        },
      ];
    });
  }

  #action(
    purpose: UnsignedVenueAction['purpose'],
    action: Record<string, unknown>,
    orderIds: readonly string[],
    now: Date,
  ): UnsignedVenueAction {
    const expiresAt = new Date(now.getTime() + SEND_WINDOW_MS);
    return { venue: this.venue, network: this.network, purpose, key: 'trading', action, orderIds, expiresAt };
  }

  /** One action for all of them, but for trailing stops, which have one each. */
  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    if (orders.length === 0) throw unsupported('no order to place');
    const together: VenueOrderRequest[] = [];
    const alone: UnsignedVenueAction[] = [];
    for (const order of orders) {
      const { type } = order.intent;
      if (type.kind === 'trailing') {
        checked(order);
        if (!order.intent.reduceOnly || order.parentId !== undefined) {
          throw unsupported('a trailing stop only closes a position, on its own');
        }
        const action = trailingAction(order, type, assetIndex(order.instrument));
        alone.push(this.#action('venue-order', action, [order.orderId], now));
      } else together.push(order);
    }
    if (together.length === 0) return alone;
    const action = { type: 'order', orders: together.map(wireOrder), grouping: groupingOf(together) };
    const ids = together.map((o) => o.orderId);
    return [this.#action('venue-order', action, ids, now), ...alone];
  }

  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[] {
    if (cancels.length === 0) throw unsupported('no order to cancel');
    const trailing = cancels.filter((c) => c.type.kind === 'trailing');
    const others = cancels.filter((c) => c.type.kind !== 'trailing');
    const actions: UnsignedVenueAction[] = [];
    if (others.length > 0) {
      const written = others.map((c) => ({ asset: assetIndex(c.instrument), cloid: clientIdOf(c.orderId) }));
      const ids = others.map((c) => c.orderId);
      actions.push(this.#action('venue-cancel', { type: 'cancelByCloid', cancels: written }, ids, now));
    }
    // By the venue's id: one it gave none yet waits for the next round.
    const known = trailing.flatMap(({ instrument, orderId, venueOrderId }) =>
      venueOrderId ? [{ orderId, a: assetIndex(instrument), o: Number(venueOrderId) }] : [],
    );
    if (known.length > 0) {
      const action = { type: 'cancel', cancels: known.map(({ a, o }) => ({ a, o })) };
      const ids = known.map((c) => c.orderId);
      actions.push(this.#action('venue-cancel', action, ids, now));
    }
    return actions;
  }

  /** Always sent, without reading what is set: changing nothing costs nothing here. */
  leverageActions(
    _account: string,
    market: { readonly instrument: Instrument; readonly leverage: number; readonly cross: boolean },
    now: Date,
  ): Promise<readonly UnsignedVenueAction[]> {
    const { instrument, leverage, cross } = market;
    if (!Number.isInteger(leverage) || leverage < 1 || leverage > instrument.maxLeverage) {
      return Promise.reject(unsupported(`leverage ${leverage} is not allowed on ${instrument.symbol}`));
    }
    const action = { type: 'updateLeverage', asset: assetIndex(instrument), isCross: cross, leverage };
    return Promise.resolve([this.#action('venue-order', action, [], now)]);
  }

  async submit(_account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    const answer = await this.#exchange.submit({
      action: signed.action,
      nonce: signed.nonce,
      signature: signatureParts(signed.signature),
      expiresAfter: signed.expiresAfter,
    });
    if (answer.status === 'err') throw new VenueRefusedError(refusalOf(answer.message), answer.message);
    return outcomesOf(answer.response, this.#exchange.service);
  }

  async findOrder(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    const user = account.toLowerCase();
    if (order.intent.type.kind !== 'trailing') return viewOf(await this.#api.orderStatus(user, clientIdOf(order.id)));
    const id = order.venueOrderId ?? (await this.#trailing.idOf(user, order, SEND_WINDOW_MS));
    if (id === null) return null;
    const raw = await this.#api.orderStatus(user, Number(id));
    const view = viewOf(raw);
    const fired = raw.status === 'order' && FIRED.has(raw.order.status);
    return view !== null && fired ? this.#trailing.fired(user, view) : view;
  }

  async openOrders(account: string): Promise<readonly OpenVenueOrder[]> {
    const raw = await this.#api.openOrders(account.toLowerCase());
    return raw.flatMap((o) => openOrderOf(o) ?? []);
  }

  async fills(account: string, since: Date): Promise<readonly VenueFillRecord[]> {
    const user = account.toLowerCase();
    const raw = await pages(
      (start) => this.#api.accountFillsPage(user, start),
      (f) => f.time,
      (f) => String(f.tid),
      since,
      FILLS_PAGE,
    );
    return raw.flatMap((f) => (f.time >= since.getTime() ? (fillOf(f, user) ?? []) : []));
  }

  async funding(account: string, since: Date): Promise<readonly FundingPayment[]> {
    const raw = await pages(
      (start) => this.#api.fundingPage(account.toLowerCase(), start),
      (p) => p.time,
      (p) => `${p.time}:${p.delta.coin ?? ''}`,
      since,
      FUNDING_PAGE,
    );
    return raw.flatMap((p) => (p.time >= since.getTime() ? (fundingOf(p) ?? []) : []));
  }

  async marks(): Promise<readonly MarketTick[]> {
    const at = new Date();
    const contexts = await this.#api.marketContexts();
    return contexts.flatMap((c): MarketTick[] => {
      const market = isPerpCoin(c.coin) ? assetOf(c.coin) : undefined;
      return market ? [{ market, kind: 'mark', price: c.ctx.markPx, at }] : [];
    });
  }

  async account(account: string): Promise<VenueAccountState> {
    const raw = await this.#api.clearinghouse(account.toLowerCase());
    return {
      equity: raw.marginSummary.accountValue,
      withdrawable: raw.withdrawable ?? decimal('0'),
      positions: positionsOf(raw).map((p) => ({
        market: p.asset,
        size: p.side === 'short' ? decimal(`-${p.size}`) : p.size,
        entryPrice: p.entryPrice ?? null,
        liquidationPrice: p.liquidationPrice ?? null,
        leverage: p.leverage ?? 1,
      })),
    };
  }
}
