import {
  decimal,
  DEFAULT_LIQUIDATION_GUARD,
  HYPERLIQUID,
  HYPERLIQUID_VENUE,
  hyperliquidPriceRule,
  lotOfDecimals,
  newOrder,
  perpAssetId,
  type FundingPayment,
  type AssetId,
  type ChainId,
  type Instrument,
  type LiquidationGuard,
  type ManagedState,
  type MarketTick,
  type OpenVenueOrder,
  type Order,
  type OrderIntent,
  type OrderToFind,
  type OurOrders,
  type RiskLimits,
  type SignedVenueAction,
  type SubmitOutcome,
  type TradingVenue,
  type UnsignedVenueAction,
  type VenueAccountState,
  type VenueAdapter,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueFillRecord,
  type VenueOrderRequest,
  type VenueOrderView,
  type VenuePositionRecord,
} from '@defigents/core';
import { HYPERLIQUID_FEATURES } from '@defigents/hyperliquid';
import type { TraderDeps } from '../src/deps.ts';
import { InstrumentBook, PriceBoard } from '../src/market.ts';
import {
  SignerRefusedError,
  SignerUnavailableError,
  type EngineSigner,
  type VenueWallet,
} from '../src/signer-client.ts';
import type {
  Cursors,
  EngineOrder,
  EngineStore,
  EngineWallet,
  FlattenEnd,
  FlattenRequest,
  ForeignActivity,
  GuardView,
  KeyNotice,
  LiquidationNotice,
  MissedStopNotice,
  ReconcileWrite,
  SeenIds,
  SendTimes,
  StoredOrder,
  TradeEvent,
  UnansweredOrder,
  VenueScope,
  WalletRef,
} from '../src/store.ts';

/** In-memory stand-ins of the engine's ports, for its unit tests. */

export const d = decimal;
export const BTC = perpAssetId(HYPERLIQUID, 'BTC');
export const BTC_PERP: Instrument = {
  venue: HYPERLIQUID,
  market: BTC,
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: lotOfDecimals(5),
  price: hyperliquidPriceRule('perp', 5),
  minNotional: d('10'),
  maxLeverage: 40,
};

export const REF: WalletRef = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  walletId: '22222222-2222-4222-8222-222222222222',
};
export const ADDRESS = '0x00000000000000000000000000000000000e0001';
export const T0 = new Date('2026-12-15T10:00:00Z');

export const LIMITS: RiskLimits = {
  maxOrderNotional: d('500'),
  maxMarketExposure: d('2000'),
  maxLeverage: 20,
  maxDailyLoss: d('1000000000000'),
  maxTotalLoss: d('1000000000000'),
  maxOrdersPerMinute: 20,
  priceBandBps: 500,
  maxDataAgeMs: 15_000,
  minLiquidationDistanceBps: 0,
};

export function marketBuy(size: string, worstPrice: string, extra: Partial<OrderIntent> = {}): OrderIntent {
  return {
    venue: HYPERLIQUID,
    market: BTC,
    side: 'buy',
    size: d(size),
    type: { kind: 'market', worstPrice: d(worstPrice) },
    reduceOnly: false,
    bot: null,
    ...extra,
  };
}

export function stopSell(size: string, triggerPrice: string, worstPrice: string): OrderIntent {
  return {
    venue: HYPERLIQUID,
    market: BTC,
    side: 'sell',
    size: d(size),
    type: { kind: 'trigger', trigger: 'stop', triggerPrice: d(triggerPrice), worstPrice: d(worstPrice) },
    reduceOnly: true,
    bot: null,
  };
}

let ids = 0;
export function orderId(): string {
  ids += 1;
  return `00000000-0000-4000-8000-${ids.toString().padStart(12, '0')}`;
}

export class MemoryStore implements EngineStore {
  wallets = new Map<string, EngineWallet>([
    [
      REF.walletId,
      { ...REF, name: 'Trading', evmAddress: ADDRESS, solanaAddress: null, archAddress: null, paused: false },
    ],
  ]);
  readonly orders = new Map<string, StoredOrder>();
  readonly fills: VenueFillRecord[] = [];
  readonly fillOwners = new Map<string, string | null>();
  held: VenueAccountState['positions'] = [];
  readonly funding: FundingPayment[] = [];
  readonly events: TradeEvent[] = [];
  readonly foreign: ForeignActivity[] = [];
  readonly unanswered: UnansweredOrder[] = [];
  /** Flattens by id, with how they ended. */
  readonly flattens = new Map<string, FlattenRequest & { end?: FlattenEnd }>();
  guard: LiquidationGuard = DEFAULT_LIQUIDATION_GUARD;
  readonly notices: LiquidationNotice[] = [];

  /** A flatten asked now, as the API writes it. */
  flatten(requestedAt: Date = T0): string {
    const id = orderId();
    this.flattens.set(id, { id, requestedAt, closes: 0, positions: 0 });
    return id;
  }

  /** Orders the engine placed for a flatten or the guard. */
  byOrigin(origin: StoredOrder['origin']): StoredOrder[] {
    return [...this.orders.values()].filter((o) => o.origin === origin);
  }

  add(
    intent: OrderIntent,
    extra: Partial<Omit<StoredOrder, 'order'>> & { readonly order?: Partial<Order> } = {},
  ): string {
    const id = orderId();
    const { order: changes, ...rest } = extra;
    this.orders.set(id, {
      order: { ...newOrder(id, intent, 'native', T0), ...changes },
      origin: 'user',
      parentId: null,
      mandateId: 'mandate-1',
      leverage: null,
      crossMargin: false,
      cancelRequested: false,
      submittedAt: null,
      managedBy: null,
      replaces: null,
      engineState: null,
      botId: null,
      ...rest,
    });
    return id;
  }

  /** A managed exit, as the API writes it. */
  addManaged(
    intent: OrderIntent,
    extra: Partial<Omit<StoredOrder, 'order'>> & { readonly order?: Partial<Order> } = {},
  ): string {
    const id = this.add(intent, { mandateId: null, ...extra });
    const stored = this.get(id);
    this.orders.set(id, { ...stored, order: { ...stored.order, execution: 'synthetic', ...extra.order } });
    return id;
  }

  /** Orders that belong to or wait for this one. */
  managedBy(id: string): StoredOrder[] {
    return [...this.orders.values()].filter((o) => o.managedBy === id);
  }

  get(id: string): StoredOrder {
    const found = this.orders.get(id);
    if (!found) throw new Error(`no order ${id}`);
    return found;
  }

  status(id: string): string {
    return this.get(id).order.status;
  }

  wallet(ref: WalletRef): Promise<EngineWallet | undefined> {
    return Promise.resolve(this.wallets.get(ref.walletId));
  }

  liveOrders(_ref: WalletRef, scope: VenueScope): Promise<StoredOrder[]> {
    const live = ['pending', 'submitted', 'open', 'partially_filled', 'unknown'];
    const here = [...this.orders.values()].filter((o) => o.order.intent.venue === scope.venue);
    return Promise.resolve(here.filter((o) => live.includes(o.order.status)));
  }

  ordersByIds(_ref: WalletRef, list: readonly string[]): Promise<StoredOrder[]> {
    return Promise.resolve(list.flatMap((id) => this.orders.get(id) ?? []));
  }

  knownOrders(_ref: WalletRef, _scope: VenueScope, seen: SeenIds): Promise<OurOrders> {
    const namesOf = ({ order }: StoredOrder) => [order.venueOrderId, order.sentAs].filter((id) => id !== null);
    const found = [...this.orders.values()].filter(
      (o) => seen.ids.includes(o.order.id) || namesOf(o).some((id) => seen.venueOrderIds.includes(id)),
    );
    const owners = seen.fillIds.map((id) => [id, this.fillOwners.get(id) ?? null] as const);
    return Promise.resolve({
      ids: new Set(found.map((o) => o.order.id)),
      byVenueId: new Map(found.flatMap((o) => namesOf(o).map((id) => [id, o.order.id]))),
      byFillId: new Map(owners.flatMap(([id, owner]) => (owner === null ? [] : [[id, owner]]))),
    });
  }

  cursors(): Promise<Cursors> {
    const last = this.fills.at(-1)?.at;
    return Promise.resolve({
      lastFillAt: last,
      lastFundingAt: this.funding.at(-1)?.at,
      positions: this.held.length,
    });
  }

  sentSince(_ref: WalletRef, since: Date): Promise<number> {
    const sent = [...this.orders.values()].filter((o) => o.submittedAt !== null && o.submittedAt >= since);
    return Promise.resolve(sent.length);
  }

  readonly answeredAt = new Map<string, Date>();
  readonly triggeredAt = new Map<string, Date>();

  saveOrders(_ref: WalletRef, list: readonly Order[], times: SendTimes = {}): Promise<void> {
    for (const order of list) {
      const stored = this.get(order.id);
      this.orders.set(order.id, { ...stored, order, submittedAt: times.submittedAt ?? stored.submittedAt });
      if (times.answeredAt) this.answeredAt.set(order.id, times.answeredAt);
    }
    return Promise.resolve();
  }

  addOrders(_ref: WalletRef, _scope: VenueScope, list: readonly EngineOrder[]): Promise<void> {
    for (const { order, managedBy, origin, triggeredAt, parentId, leverage, mandateId, botId } of list) {
      this.orders.set(order.id, {
        order,
        origin,
        parentId: parentId ?? null,
        mandateId: mandateId ?? null,
        leverage: leverage ?? null,
        crossMargin: false,
        cancelRequested: false,
        submittedAt: null,
        managedBy,
        replaces: null,
        engineState: null,
        botId: botId ?? null,
      });
      this.triggeredAt.set(order.id, triggeredAt);
    }
    return Promise.resolve();
  }

  saveManagedState(_ref: WalletRef, id: string, state: ManagedState): Promise<void> {
    this.orders.set(id, { ...this.get(id), engineState: state });
    return Promise.resolve();
  }

  requestCancels(_ref: WalletRef, list: readonly string[]): Promise<void> {
    const live = ['pending', 'submitted', 'open', 'partially_filled', 'unknown'];
    for (const id of list) {
      const stored = this.get(id);
      if (live.includes(stored.order.status)) this.orders.set(id, { ...stored, cancelRequested: true });
    }
    return Promise.resolve();
  }

  managedOrders(_ref: WalletRef, list: readonly string[]): Promise<StoredOrder[]> {
    return Promise.resolve([...this.orders.values()].filter((o) => o.managedBy !== null && list.includes(o.managedBy)));
  }

  positions(): Promise<VenuePositionRecord[]> {
    return Promise.resolve([...this.held]);
  }

  async saveReconciliation(ref: WalletRef, scope: VenueScope, write: ReconcileWrite): Promise<void> {
    for (const { fill, orderId: owner } of write.fills) {
      if (this.fillOwners.has(fill.id)) continue;
      this.fillOwners.set(fill.id, owner);
      this.fills.push(fill);
    }
    await this.saveOrders(ref, write.orders);
    this.held = write.positions;
    this.funding.push(...write.funding);
    await this.recordEvents(ref, scope, write.events);
  }

  recordEvents(_ref: WalletRef, _scope: VenueScope, list: readonly TradeEvent[]): Promise<void> {
    this.#insert(list);
    return Promise.resolve();
  }

  #insert(list: readonly TradeEvent[]): number {
    const fresh = list.filter(
      (e) => e.once === undefined || !this.events.some((seen) => seen.kind === e.kind && seen.once === e.once),
    );
    this.events.push(...fresh);
    return fresh.length;
  }

  openFlatten(): Promise<FlattenRequest | undefined> {
    return Promise.resolve([...this.flattens.values()].find((f) => f.end === undefined));
  }

  saveFlattenProgress(
    _ref: WalletRef,
    id: string,
    progress: Pick<FlattenRequest, 'closes' | 'positions'>,
  ): Promise<void> {
    const found = this.flattens.get(id);
    if (found) this.flattens.set(id, { ...found, ...progress });
    return Promise.resolve();
  }

  finishFlatten(_ref: WalletRef, id: string, end: FlattenEnd): Promise<void> {
    const found = this.flattens.get(id);
    if (found) this.flattens.set(id, { ...found, closes: end.closes, positions: end.positions, end });
    return Promise.resolve();
  }

  guardView(): Promise<GuardView> {
    const guarded = this.byOrigin('guard');
    const lastReduceAt = new Map<AssetId, Date>();
    for (const o of guarded) lastReduceAt.set(o.order.intent.market, this.triggeredAt.get(o.order.id) ?? T0);
    const live = ['pending', 'submitted', 'open', 'partially_filled', 'unknown'];
    return Promise.resolve({
      guard: this.guard,
      flattening: [...this.flattens.values()].some((f) => f.end === undefined),
      positions: [...this.held],
      lastReduceAt,
      reducing: new Set(guarded.filter((o) => live.includes(o.order.status)).map((o) => o.order.intent.market)),
    });
  }

  liquidationNear(_ref: WalletRef, notice: LiquidationNotice): Promise<void> {
    this.notices.push(notice);
    return Promise.resolve();
  }

  async guardReduce(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: LiquidationNotice): Promise<void> {
    await this.addOrders(ref, scope, [order]);
    this.notices.push(notice);
  }

  readonly missedStops: MissedStopNotice[] = [];

  async missedStop(ref: WalletRef, scope: VenueScope, order: EngineOrder, notice: MissedStopNotice): Promise<void> {
    await this.addOrders(ref, scope, [order]);
    this.missedStops.push(notice);
  }

  readonly renewedKeys: string[] = [];
  readonly keyNotices: KeyNotice[] = [];

  keyRenewed(_ref: WalletRef, _scope: VenueScope, { address }: { readonly address: string }): Promise<void> {
    this.renewedKeys.push(address);
    return Promise.resolve();
  }

  keyNotRenewed(_ref: WalletRef, _scope: VenueScope, notice: KeyNotice): Promise<void> {
    this.keyNotices.push(notice);
    return Promise.resolve();
  }

  foreignActivity(ref: WalletRef, _scope: VenueScope, activity: ForeignActivity): Promise<void> {
    if (this.#insert(activity.events) > 0) {
      this.foreign.push(activity);
      this.#pause(ref);
    }
    return Promise.resolve();
  }

  unansweredOrder(ref: WalletRef, _scope: VenueScope, unanswered: UnansweredOrder): Promise<void> {
    this.unanswered.push(unanswered);
    this.#pause(ref);
    return Promise.resolve();
  }

  #pause(ref: WalletRef): void {
    const wallet = this.wallets.get(ref.walletId);
    if (wallet) this.wallets.set(ref.walletId, { ...wallet, paused: true });
  }
}

/** Answers to an action, given what it places or cancels. */
type SubmitHandler = (signed: SignedVenueAction) => readonly SubmitOutcome[];

export class FakeVenue implements VenueAdapter {
  readonly id = 'fake-venue';
  readonly venue: ChainId = HYPERLIQUID;
  readonly network = 'mainnet' as const;
  readonly features: VenueFeatures = HYPERLIQUID_FEATURES;
  /** The accounts asked for. */
  readonly accounts: string[] = [];
  readonly sent: SignedVenueAction[] = [];
  onSubmit: SubmitHandler = (signed) => {
    const orders = (signed.action.orders ?? []) as string[];
    return orders.map((id, i) => ({
      status: 'open',
      venueOrderId: `${String(this.sent.length)}${String(i)}-${id.slice(-4)}`,
    }));
  };
  views = new Map<string, VenueOrderView | null>();
  open: OpenVenueOrder[] = [];
  fillList: VenueFillRecord[] = [];
  fundingList: FundingPayment[] = [];
  state: VenueAccountState = { equity: d('1000'), withdrawable: d('1000'), positions: [] };
  lookups: string[] = [];

  /** The one market it has. */
  instrument: Instrument = BTC_PERP;

  instruments(): Promise<readonly Instrument[]> {
    return Promise.resolve([this.instrument]);
  }

  #action(
    purpose: UnsignedVenueAction['purpose'],
    action: Record<string, unknown>,
    orderIds: readonly string[],
    now: Date,
  ): UnsignedVenueAction {
    return {
      venue: this.venue,
      network: 'mainnet',
      purpose,
      key: 'trading',
      action,
      orderIds,
      expiresAt: new Date(now.getTime() + 20_000),
    };
  }

  /** How it takes orders: all at once, or one by one but for an entry with its exits. */
  oneByOne = false;
  /** What sets a leverage, one action each; a venue that has it already needs none. */
  settings: readonly string[] = ['updateLeverage'];

  #split<T extends { readonly orderId: string }>(items: readonly T[]): readonly T[][] {
    return this.oneByOne ? items.map((item) => [item]) : [[...items]];
  }

  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    const withExits = orders.some((o) => o.parentId !== undefined);
    return (withExits ? [orders] : this.#split(orders)).map((group) => {
      const ids = group.map((o) => o.orderId);
      return this.#action('venue-order', { type: 'order', orders: ids }, ids, now);
    });
  }

  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[] {
    return this.#split(cancels).map((group) => {
      const ids = group.map((c) => c.orderId);
      return this.#action('venue-cancel', { type: 'cancel', orders: ids }, ids, now);
    });
  }

  leverageActions(
    _account: string,
    { leverage, cross }: { readonly leverage: number; readonly cross: boolean },
    now: Date,
  ): Promise<readonly UnsignedVenueAction[]> {
    return Promise.resolve(
      this.settings.map((type) => this.#action('venue-order', { type, leverage, cross }, [], now)),
    );
  }

  submit(_account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    try {
      const outcomes = this.onSubmit(signed);
      this.sent.push(signed);
      return Promise.resolve(outcomes);
    } catch (error) {
      this.sent.push(signed);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  findOrder(_account: string, { id }: OrderToFind): Promise<VenueOrderView | null> {
    this.lookups.push(id);
    return Promise.resolve(this.views.get(id) ?? null);
  }

  openOrders(): Promise<readonly OpenVenueOrder[]> {
    return Promise.resolve(this.open);
  }

  fills(_account: string, since: Date): Promise<readonly VenueFillRecord[]> {
    return Promise.resolve(this.fillList.filter((f) => f.at >= since));
  }

  funding(_account: string, since: Date): Promise<readonly FundingPayment[]> {
    return Promise.resolve(this.fundingList.filter((f) => f.at >= since));
  }

  marks(): Promise<readonly MarketTick[]> {
    return Promise.resolve([{ market: this.instrument.market, kind: 'mark', price: d('100000'), at: T0 }]);
  }

  account(address: string): Promise<VenueAccountState> {
    this.accounts.push(address);
    return Promise.resolve(this.state);
  }
}

export class FakeSigner implements EngineSigner {
  mode: 'ok' | 'refuse' | 'down' = 'ok';
  readonly calls: { wallet: VenueWallet; mandateId: string | null; unsigned: UnsignedVenueAction }[] = [];

  signOrder(wallet: VenueWallet, mandateId: string | null, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    return this.#sign(wallet, mandateId, unsigned);
  }

  signCancel(wallet: VenueWallet, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    return this.#sign(wallet, null, unsigned);
  }

  #sign(wallet: VenueWallet, mandateId: string | null, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    this.calls.push({ wallet, mandateId, unsigned });
    if (this.mode === 'refuse') return Promise.reject(new SignerRefusedError('MANDATE_REFUSED', 'outside the mandate'));
    if (this.mode === 'down') return Promise.reject(new SignerUnavailableError('the signer did not answer'));
    return Promise.resolve({
      unsigned,
      action: unsigned.action,
      nonce: this.calls.length,
      signature: `0x${'1'.repeat(128)}1b`,
      signer: ADDRESS,
      expiresAfter: unsigned.expiresAt?.getTime() ?? null,
    });
  }
}

export interface Harness {
  readonly deps: TraderDeps;
  readonly store: MemoryStore;
  readonly venue: FakeVenue;
  readonly signer: FakeSigner;
  readonly prices: PriceBoard;
  /** Moves the clock. */
  readonly at: (time: Date) => void;
}

export function harness(venue = new FakeVenue(), info: TradingVenue = HYPERLIQUID_VENUE): Harness {
  const store = new MemoryStore();
  const { market } = venue.instrument;
  const signer = new FakeSigner();
  let now = T0;
  const instruments = new InstrumentBook(venue, () => now.getTime());
  const prices = new PriceBoard({ markets: () => instruments.markets(), onReconnect: () => undefined });
  prices.ticks([{ market, kind: 'mid', price: d('100000'), at: T0 }]);
  const deps: TraderDeps = {
    store,
    venue,
    info,
    signer,
    instruments,
    prices,
    limits: LIMITS,
    now: () => now,
  };
  return {
    deps,
    store,
    venue,
    signer,
    prices,
    at: (time) => {
      now = time;
      prices.ticks([{ market, kind: 'mid', price: d('100000'), at: time }]);
    },
  };
}

export function fill(id: string, order: StoredOrder, size: string, at: Date, venueOrderId?: string): VenueFillRecord {
  return {
    id,
    market: order.order.intent.market,
    side: order.order.intent.side,
    size: d(size),
    price: d('100000'),
    fee: d('0.05'),
    at,
    orderId: order.order.id,
    venueOrderId: venueOrderId ?? order.order.venueOrderId ?? 'v-unknown',
    kind: 'trade',
    closedPnl: d('0'),
  };
}
