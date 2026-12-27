import {
  chooseExecution,
  parseAssetId,
  SwapRefusedError,
  VenueRefusedError,
  type AssetId,
  type ChainId,
  type MarketStream,
  type MarketTick,
  type OrderToFind,
  type SignedAccountAction,
  type SignedVenueAction,
  type SubmitOutcome,
  type SwapRequest,
  type SwapRouteProvider,
  type UnsignedVenueAction,
  type VenueAccounts,
  type VenueAdapter,
  type VenueOrderRequest,
  type VenuePurpose,
} from '@defigents/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../clock.ts';
import { ProviderError } from '../errors.ts';
import type { FetchFn } from '../http.ts';
import type { SocketFactory, SocketLike } from '../socket.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

/** Capability contract suites of execution (ADR 0042): order-book venues, swap routes, price streams. */

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const NONZERO = /[1-9]/;

/** An exact decimal above zero. */
const isPositive = (value: string): boolean => DECIMAL.test(value) && !value.startsWith('-') && NONZERO.test(value);

const silentFetch: FetchFn = () => Promise.reject(new Error('no call expected'));

async function rejectionOf(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => undefined,
    (reason: unknown) => reason,
  );
}

export interface VenueAdapterContract {
  readonly create: AdapterFactory<VenueAdapter>;
  readonly recordedAt: Date;
  /** Answers the reading of the venue's markets. */
  readonly instruments: FetchFn;
  /** Answers the reading of the markets' marks. */
  readonly marks: FetchFn;
  /** Orders to build: at least one of each kind the venue says it holds. */
  readonly orders: readonly VenueOrderRequest[];
  /** The venue's ids of those orders, where a cancel needs one it could have given; ours stand for them elsewhere. */
  readonly venueOrderIds?: readonly string[];
  /** An order the venue cannot hold natively, when there is such a kind. */
  readonly unsupported?: VenueOrderRequest;
  /**
   * Answers what the venue reads before it sets a market's leverage; without it nothing may be read.
   * Null for a venue that takes the leverage with the entry: it has no such actions.
   */
  readonly settings?: FetchFn | null;
  /** A signed action, as recorded on the testnet, with the venue's answer for each order. */
  readonly submitted: {
    readonly signed: SignedVenueAction;
    readonly fetch: FetchFn;
    readonly statuses: readonly SubmitOutcome['status'][];
  };
  /** A signed action the venue refused as a whole (an invalid signature, say). */
  readonly refused: { readonly signed: SignedVenueAction; readonly fetch: FetchFn };
  /** Fails only the sending, for a venue that reads something before it: without that, nothing was sent. */
  readonly outage?: FetchFn;
  /** An account with open orders, fills and funding since `since`, and a position. */
  readonly account: { readonly address: string; readonly since: Date; readonly fetch: FetchFn };
  /** Lookups of our orders: one the venue has, one it never saw. */
  readonly lookup: {
    readonly fetch: FetchFn;
    readonly known: OrderToFind;
    readonly unknown: OrderToFind;
  };
  /** The venue's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

/** Actions of one purpose for the trading key, that name each of these orders once and in turn. */
function expectActionsFor(
  adapter: VenueAdapter,
  actions: readonly UnsignedVenueAction[],
  wanted: { readonly purpose: VenuePurpose; readonly orderIds: readonly string[] },
  now: Date,
): void {
  expect(actions.flatMap((a) => a.orderIds)).toEqual(wanted.orderIds);
  for (const action of actions) {
    const { venue, network } = adapter;
    expect(action).toMatchObject({ venue, network, key: 'trading', purpose: wanted.purpose });
    if (action.expiresAt !== null) expect(action.expiresAt.getTime()).toBeGreaterThan(now.getTime());
  }
}

function describeVenueReads(contract: VenueAdapterContract): void {
  const adapter = (fetch: FetchFn) => contract.create(fetch, new ManualClock(contract.recordedAt.getTime()));

  it('lists its markets with the shape orders need', async () => {
    const venue = adapter(contract.instruments);
    const instruments = await venue.instruments();
    expect(instruments.length).toBeGreaterThan(0);
    expect(new Set(instruments.map((i) => i.symbol)).size).toBe(instruments.length);
    expect(new Set(instruments.map((i) => i.venueRef)).size).toBe(instruments.length);
    for (const instrument of instruments) {
      expect(instrument.venue).toBe(venue.venue);
      expect(parseAssetId(instrument.market).chainId).toBe(venue.venue);
      expect(instrument.lot).toSatisfy(isPositive);
      expect(instrument.minNotional).toMatch(DECIMAL);
      expect(Number.isInteger(instrument.maxLeverage) && instrument.maxLeverage >= 1).toBe(true);
    }
  });

  it("reads the mark of its markets, each a positive price of one of the venue's markets", async () => {
    const venue = adapter(contract.marks);
    const marks = await venue.marks();
    expect(marks.length).toBeGreaterThan(0);
    expect(new Set(marks.map((m) => m.market)).size).toBe(marks.length);
    for (const mark of marks) {
      expect(parseAssetId(mark.market).chainId).toBe(venue.venue);
      expect(mark.price).toSatisfy(isPositive);
      expect(mark.kind).toBe('mark');
    }
  });

  it('reads open orders, fills and the account in exact decimals', async () => {
    const { address, since, fetch } = contract.account;
    const venue = adapter(fetch);
    for (const order of await venue.openOrders(address)) {
      expect(order.size).toSatisfy(isPositive);
      expect(order.remaining).toMatch(DECIMAL);
      expect(order.price).toSatisfy(isPositive);
      expect(order.status).toBe('open');
    }
    const fills = await venue.fills(address, since);
    expect(new Set(fills.map((f) => f.id)).size).toBe(fills.length);
    for (const [index, fill] of fills.entries()) {
      expect(fill.at.getTime()).toBeGreaterThanOrEqual(since.getTime());
      if (index > 0) expect(fill.at.getTime()).toBeGreaterThanOrEqual(fills[index - 1]?.at.getTime() ?? 0);
      expect(fill.size).toSatisfy(isPositive);
      expect(fill.price).toSatisfy(isPositive);
      expect(fill.fee).toMatch(DECIMAL);
      expect(fill.closedPnl).toMatch(DECIMAL);
      expect(['trade', 'liquidation', 'adl']).toContain(fill.kind);
    }
    const funding = await venue.funding(address, since);
    for (const [index, payment] of funding.entries()) {
      expect(payment.at.getTime()).toBeGreaterThanOrEqual(since.getTime());
      if (index > 0) expect(payment.at.getTime()).toBeGreaterThanOrEqual(funding[index - 1]?.at.getTime() ?? 0);
      expect(parseAssetId(payment.market).chainId).toBe(venue.venue);
      expect(payment.amount).toMatch(DECIMAL);
      expect(payment.rate).toMatch(DECIMAL);
      expect(payment.size).toMatch(DECIMAL);
    }
    const account = await venue.account(address);
    expect(account.equity).toMatch(DECIMAL);
    expect(account.withdrawable).toMatch(DECIMAL);
    for (const position of account.positions) expect(position.size).toMatch(DECIMAL);
  });

  it('finds our order by its id, and says so when it never saw one', async () => {
    const venue = adapter(contract.lookup.fetch);
    const known = await venue.findOrder(contract.account.address, contract.lookup.known);
    expect(known?.venueOrderId.length).toBeGreaterThan(0);
    expect(await venue.findOrder(contract.account.address, contract.lookup.unknown)).toBeNull();
  });

  it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
    'fails cleanly on %s when reading, never as a refusal',
    async (_label, scenario) => {
      await expectCleanFailure(async () => {
        await adapter(scenario.fetch).fills(contract.account.address, contract.account.since);
        return { failedCount: 0, requested: 1 };
      }, [...scenario.kinds, 'circuit-open']);
    },
  );
}

function describeVenueActions(contract: VenueAdapterContract): void {
  const now = contract.recordedAt;
  const adapter = (fetch: FetchFn) => contract.create(fetch, new ManualClock(now.getTime()));
  const { address } = contract.account;

  it('builds order, cancel and leverage actions for the trading key, sending nothing', async () => {
    const venue = adapter(silentFetch);
    for (const request of contract.orders) {
      expect(chooseExecution(request.intent.type, request.intent.reduceOnly, venue.features)).toBe('native');
    }
    const orderIds = contract.orders.map((o) => o.orderId);
    expectActionsFor(venue, venue.orderActions(contract.orders, now), { purpose: 'venue-order', orderIds }, now);
    const cancels = venue.cancelActions(
      contract.orders.map((o, i) => ({
        instrument: o.instrument,
        orderId: o.orderId,
        type: o.intent.type,
        withEntry: o.parentId !== undefined,
        venueOrderId: contract.venueOrderIds?.[i] ?? o.orderId,
      })),
      now,
    );
    expectActionsFor(venue, cancels, { purpose: 'venue-cancel', orderIds }, now);
    const instrument = contract.orders[0]?.instrument;
    if (!instrument) return;
    const reading = adapter(contract.settings ?? silentFetch);
    const settings = await reading.leverageActions(address, { instrument, leverage: 1, cross: false }, now);
    expect(settings.length > 0).toBe(contract.settings !== null);
    expectActionsFor(reading, settings, { purpose: 'venue-order', orderIds: [] }, now);
  });

  it('refuses to build an order it cannot hold natively', () => {
    const { unsupported } = contract;
    if (unsupported === undefined) return;
    const venue = adapter(silentFetch);
    expect(() => venue.orderActions([unsupported], now)).toThrow(VenueRefusedError);
  });

  it('sends a signed action and answers for each order, in turn', async () => {
    const outcomes = await adapter(contract.submitted.fetch).submit(address, contract.submitted.signed);
    expect(outcomes.map((o) => o.status)).toEqual(contract.submitted.statuses);
  });

  it('tells a refused action from an outage', async () => {
    const refused = await rejectionOf(() => adapter(contract.refused.fetch).submit(address, contract.refused.signed));
    expect(refused).toBeInstanceOf(VenueRefusedError);
    const outage = await rejectionOf(() =>
      adapter(contract.outage ?? failureScenarios(undefined)[1]?.fetch ?? silentFetch).submit(
        address,
        contract.submitted.signed,
      ),
    );
    // Unknown outcome: never a refusal, or the engine would think the order is not there.
    expect(outage).toBeInstanceOf(ProviderError);
  });
}

/** An order-book venue: markets, actions for the signer, sending, and reading back what happened. */
export function describeVenueAdapterContract(name: string, contract: VenueAdapterContract): void {
  describe(`VenueAdapter contract: ${name}`, () => {
    describeVenueReads(contract);
    describeVenueActions(contract);
  });
}

export interface VenueAccountsContract {
  readonly create: AdapterFactory<VenueAccounts>;
  /** A public account with a position, and the answers of its reading. */
  readonly account: { readonly address: string; readonly fetch: FetchFn };
  /** False for a venue that keeps no value over time: it says so with no points. */
  readonly keepsValues?: false;
  /** Signed account actions; none where the wallet moves its account with its own transactions. */
  readonly actions?: {
    /** One the venue accepted, and its answer. */
    readonly accepted: { readonly signed: SignedAccountAction; readonly fetch: FetchFn };
    /** One it refused as a whole (an invalid signature, say), as recorded. */
    readonly refused: { readonly signed: SignedAccountAction; readonly fetch: FetchFn };
  };
  /** A public account with a deposit from `since` on, and the answers of its reading. */
  readonly deposits: { readonly address: string; readonly since: Date; readonly fetch: FetchFn };
  readonly rateLimitBody?: unknown;
}

/**
 * The account side of a venue (Agents 3-5): exact amounts and comparable addresses, a refusal told
 * apart from an outage (then a withdrawal may have gone out, and nobody may say it did not).
 */
export function describeVenueAccountsContract(name: string, contract: VenueAccountsContract): void {
  describe(`VenueAccounts contract: ${name}`, () => {
    const accounts = (fetch: FetchFn) => contract.create(fetch, new ManualClock());
    const { actions } = contract;

    it('reads the account with exact amounts', async () => {
      const overview = await accounts(contract.account.fetch).overview(contract.account.address);
      for (const amount of [overview.equity, overview.withdrawable, overview.marginUsed, overview.spotQuote]) {
        expect(amount).toMatch(DECIMAL);
      }
      expect(overview.positions.length).toBeGreaterThan(0);
      for (const position of overview.positions) {
        expect(parseAssetId(position.market).chainId).toBe(accounts(silentFetch).venue);
        expect(isPositive(position.size)).toBe(true);
        expect(position.unrealizedPnl).toMatch(DECIMAL);
      }
      for (const key of overview.tradingKeys ?? []) {
        expect(key.address).toBe(key.address.startsWith('0x') ? key.address.toLowerCase() : key.address);
      }
    });

    it("reads the account's value over time, oldest first, with exact amounts", async () => {
      const points = await accounts(contract.account.fetch).valueHistory(contract.account.address);
      expect(points.length > 0).toBe(contract.keepsValues !== false);
      for (const point of points) expect(point.value).toMatch(DECIMAL);
      const times = points.map((p) => p.at.getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));
    });

    it('reads the deposits credited from a moment on, oldest first, with exact amounts', async () => {
      const { address, since, fetch } = contract.deposits;
      const credits = await accounts(fetch).deposits(address, since);
      expect(credits.length).toBeGreaterThan(0);
      for (const credit of credits) {
        expect(isPositive(credit.amount)).toBe(true);
        expect(credit.at.getTime()).toBeGreaterThanOrEqual(since.getTime());
      }
      const times = credits.map((c) => c.at.getTime());
      expect(times).toEqual(times.toSorted((a, b) => a - b));
    });

    it.skipIf(!actions)('sends an accepted action and says when the venue refuses one', async () => {
      if (!actions) return;
      const { accepted, refused: denied } = actions;
      await expect(accounts(accepted.fetch).submitAccountAction(accepted.signed)).resolves.toBe(undefined);
      const refused = await rejectionOf(() => accounts(denied.fetch).submitAccountAction(denied.signed));
      expect(refused).toBeInstanceOf(VenueRefusedError);
      expect((refused as VenueRefusedError).reason).toBe('rejected');
      expect((refused as VenueRefusedError).message.length).toBeGreaterThan(0);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'never mistakes %s for a refusal',
      async (_label, scenario) => {
        if (actions) {
          const { signed } = actions.accepted;
          const failed = await rejectionOf(() => accounts(scenario.fetch).submitAccountAction(signed));
          expect(failed).toBeInstanceOf(ProviderError);
          expect(failed).not.toBeInstanceOf(VenueRefusedError);
        }
        await expectCleanFailure(async () => {
          await accounts(scenario.fetch).overview(contract.account.address);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
        // A failure must throw: no deposits would read as "not credited yet".
        await expectCleanFailure(async () => {
          await accounts(scenario.fetch).deposits(contract.deposits.address, contract.deposits.since);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface SwapRouteContract {
  readonly create: AdapterFactory<SwapRouteProvider>;
  readonly recordedAt: Date;
  readonly request: SwapRequest;
  /** Answers the quote and the build of `request`. */
  readonly fetch: FetchFn;
  /** A pair with no route, and its answer. */
  readonly noRoute: { readonly request: SwapRequest; readonly fetch: FetchFn };
  readonly unsupportedChain: ChainId;
  readonly rateLimitBody?: unknown;
}

/**
 * Swap routes: a quote for exactly what was asked, a call to the quote's router that guarantees a
 * least output and needs at most an exact allowance, and an outage never mistaken for "no route".
 */
export function describeSwapRouteContract(name: string, contract: SwapRouteContract): void {
  describe(`SwapRouteProvider contract: ${name}`, () => {
    const provider = (fetch: FetchFn) => contract.create(fetch, new ManualClock(contract.recordedAt.getTime()));
    const { request } = contract;

    it('quotes what was asked and builds it with the same guaranteed output', async () => {
      const routes = provider(contract.fetch);
      const quote = await routes.quote(request);
      expect(quote).toMatchObject({ chain: request.chain, sell: request.sell, buy: request.buy });
      expect(quote.sellAmount).toBe(request.amount);
      expect(quote.minBuy).toBeGreaterThan(0n);
      expect(quote.minBuy).toBeLessThanOrEqual(quote.expectedBuy);
      expect(quote.router.length).toBeGreaterThan(0);
      expect(quote.expiresAt.getTime()).toBeGreaterThan(contract.recordedAt.getTime());
      const swap = await routes.build(request, quote);
      expect(swap).toMatchObject({
        provider: quote.provider,
        chain: request.chain,
        router: quote.router,
        sellAmount: request.amount,
      });
      expect(swap.minBuy).toBeGreaterThan(0n);
      expect(swap.minBuy).toBeLessThanOrEqual(quote.expectedBuy);
      if (swap.call.family === 'eip155') {
        expect(swap.call.to).toBe(quote.router);
        expect(swap.call.data).toMatch(/^0x(?:[0-9a-f]{2})+$/u);
      } else {
        expect(swap.call.instructions.some((i) => i.program === quote.router)).toBe(true);
        // The wallet signs: its address is one of the accounts the signer reads in the message.
        expect(swap.call.staticAccounts).toContain(request.wallet);
      }
      if (swap.approval !== null) {
        expect(swap.approval).toMatchObject({ spender: quote.router, amount: request.amount });
      }
    });

    it('says when there is no route', async () => {
      const refused = await rejectionOf(() => provider(contract.noRoute.fetch).quote(contract.noRoute.request));
      expect(refused).toBeInstanceOf(SwapRefusedError);
      expect((refused as SwapRefusedError).reason).toBe('no-route');
    });

    it('refuses a chain it does not serve, without calling anyone', async () => {
      const silent = provider(silentFetch);
      expect(silent.supportsChain(contract.unsupportedChain)).toBe(false);
      expect(silent.supportsChain(request.chain)).toBe(true);
      const refused = await rejectionOf(() => silent.quote({ ...request, chain: contract.unsupportedChain }));
      expect((refused as SwapRefusedError).reason).toBe('unsupported');
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s, never as a refusal',
      async (_label, scenario) => {
        await expectCleanFailure(async () => {
          await provider(scenario.fetch).quote(request);
          return { failedCount: 0, requested: 1 };
        }, [...scenario.kinds, 'circuit-open']);
      },
    );
  });
}

type Listener = (event: { data: unknown }) => void;

/** A socket the test drives: it opens, delivers messages and closes on command. */
class ScriptedSocket implements SocketLike {
  readonly sent: string[] = [];
  closed = false;
  readonly #listeners = new Map<string, Listener[]>();

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  emit(type: 'open' | 'close' | 'message', data?: unknown): void {
    for (const listener of this.#listeners.get(type) ?? []) listener({ data });
  }
}

export interface MarketStreamContract {
  readonly create: (connect: SocketFactory, clock: Clock) => MarketStream;
  readonly recordedAt: Date;
  readonly markets: readonly AssetId[];
  /** Frames recorded from the venue after subscribing, prices of other markets included. */
  readonly messages: readonly string[];
}

/**
 * Price streams: subscribe on each connection, pass on exact prices of the markets asked only, say
 * when the connection goes and comes back (the engine reconciles then), and stop when told.
 */
export function describeMarketStreamContract(name: string, contract: MarketStreamContract): void {
  describe(`MarketStream contract: ${name}`, () => {
    let sockets: ScriptedSocket[];
    const connect: SocketFactory = () => {
      const socket = new ScriptedSocket();
      sockets.push(socket);
      return socket;
    };

    beforeEach(() => {
      vi.useFakeTimers({ now: contract.recordedAt });
      sockets = [];
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function listen() {
      const ticks: MarketTick[] = [];
      const states: string[] = [];
      const stream = contract.create(connect, new ManualClock(contract.recordedAt.getTime()));
      const stop = stream.listen({
        markets: () => contract.markets,
        ticks: (batch) => ticks.push(...batch),
        connection: (state) => states.push(state),
      });
      return { ticks, states, stop };
    }

    it('subscribes on connection and passes on exact prices of the markets asked only', () => {
      const { ticks, states, stop } = listen();
      sockets[0]?.emit('open');
      expect(states).toEqual(['up']);
      expect(sockets[0]?.sent.length).toBeGreaterThan(0);
      for (const message of contract.messages) sockets[0]?.emit('message', message);
      expect(ticks.length).toBeGreaterThan(0);
      for (const tick of ticks) {
        expect(contract.markets).toContain(tick.market);
        expect(tick.price).toSatisfy(isPositive);
        expect(['mid', 'mark']).toContain(tick.kind);
        expect(Number.isNaN(tick.at.getTime())).toBe(false);
      }
      stop();
    });

    it('says when the connection goes, and subscribes again when it comes back', () => {
      const { states, stop } = listen();
      sockets[0]?.emit('open');
      sockets[0]?.emit('close');
      expect(states).toEqual(['up', 'down']);
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(2);
      sockets[1]?.emit('open');
      expect(states).toEqual(['up', 'down', 'up']);
      expect(sockets[1]?.sent.length).toBeGreaterThan(0);
      stop();
    });

    it('stops when told: the socket closes and nothing more comes', () => {
      const { ticks, stop } = listen();
      sockets[0]?.emit('open');
      stop();
      expect(sockets[0]?.closed).toBe(true);
      for (const message of contract.messages) sockets[0]?.emit('message', message);
      expect(ticks).toEqual([]);
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
    });
  });
}
