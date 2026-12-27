import { HYPERLIQUID_VENUE, PACIFICA, PACIFICA_VENUE, type Instrument, type MarketListener } from '@defigents/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletRunner } from '../src/runner.ts';
import { Supervisor } from '../src/supervisor.ts';
import { VenueDesk } from '../src/venue-desk.ts';
import { ADDRESS, BTC, BTC_PERP, d, FakeSigner, FakeVenue, LIMITS, marketBuy, MemoryStore, REF, T0 } from './fakes.ts';

/** Solana's clock sysvar: nobody's wallet, with capitals that must survive. */
const SOLANA = 'SysvarC1ock11111111111111111111111111111111';

/** A price stream the test opens and breaks by hand. */
class FakeStream {
  readonly id = 'fake-stream';
  readonly venue;
  listener: MarketListener | undefined;
  constructor(venue: FakeVenue) {
    this.venue = venue.venue;
  }
  listen(listener: MarketListener): () => void {
    this.listener = listener;
    listener.connection('up', T0);
    listener.ticks([{ market: BTC, kind: 'mid', price: d('100000'), at: T0 }]);
    return () => {
      this.listener = undefined;
    };
  }
  breakAndReturn(): void {
    this.listener?.connection('down', T0);
    this.listener?.connection('up', T0);
  }
}

/** The second venue: its accounts are Solana addresses. */
class SecondVenue extends FakeVenue {
  override readonly venue = PACIFICA;
}

function deskOf(store: MemoryStore, venue: FakeVenue) {
  const stream = new FakeStream(venue);
  const signer = new FakeSigner();
  // The second one is still on trial: its orders are kept small.
  const info = venue.venue === PACIFICA ? { ...PACIFICA_VENUE, openingCap: d('20') } : HYPERLIQUID_VENUE;
  const desk = new VenueDesk({ info, venue, stream, store, signer, limits: LIMITS, now: () => T0, retryMs: 1000 });
  return { desk, stream, signer };
}

function supervise(desks: readonly VenueDesk[]) {
  const runners: WalletRunner[] = [];
  const supervisor = new Supervisor({
    holder: 'engine-1',
    leases: { claim: () => Promise.resolve([REF]), release: () => Promise.resolve(1) },
    runnersOf: (ref, leaseValid) => {
      runners.push(...desks.map((desk) => new WalletRunner(ref, desk.workOf(ref), leaseValid, desk.deps.info.slug)));
      return runners;
    },
    reconcileMs: 60_000,
  });
  const idle = (venue: string) => runners.find((r) => r.venue === venue)?.idle();
  return { supervisor, idle };
}

function withBothAddresses(store: MemoryStore): void {
  store.wallets.set(REF.walletId, {
    ...REF,
    name: 'Trading',
    evmAddress: ADDRESS,
    solanaAddress: SOLANA,
    archAddress: null,
    paused: false,
  });
}

describe('VenueDesk', () => {
  it('uses, on each venue, the address that is the account there', async () => {
    const store = new MemoryStore();
    withBothAddresses(store);
    const first = new FakeVenue();
    const second = new SecondVenue();
    const desks = [deskOf(store, first).desk, deskOf(store, second).desk];
    for (const desk of desks) {
      await desk.open(() => undefined);
      await desk.workOf(REF).reconcile();
    }
    expect(first.accounts).toEqual([ADDRESS]);
    expect(second.accounts).toEqual([SOLANA]);
  });

  it('sends each order to its own venue only', async () => {
    const store = new MemoryStore();
    withBothAddresses(store);
    const first = new FakeVenue();
    const second = new SecondVenue();
    const here = deskOf(store, first);
    const there = deskOf(store, second);
    await Promise.all([here.desk.open(() => undefined), there.desk.open(() => undefined)]);
    const order = store.add(marketBuy('0.001', '101000'));

    expect(await there.desk.workOf(REF).send()).toBe(false);
    expect(store.status(order)).toBe('pending');
    expect(await here.desk.workOf(REF).send()).toBe(true);

    expect(first.sent).toHaveLength(1);
    expect(here.signer.calls[0]?.wallet).toMatchObject({ venue: HYPERLIQUID_VENUE.venue });
    expect(second.sent).toEqual([]);
    expect(there.signer.calls).toEqual([]);
  });

  it("holds the orders to the cap of a venue on trial, and to the platform's elsewhere", () => {
    const store = new MemoryStore();
    const caps = [new FakeVenue(), new SecondVenue()].map((v) => deskOf(store, v).desk.deps.limits.maxOrderNotional);
    expect(caps).toEqual(['500', '20']);
  });

  it('leaves alone a wallet without an account there', async () => {
    const store = new MemoryStore();
    store.wallets.set(REF.walletId, {
      ...REF,
      name: 'Swaps',
      evmAddress: null,
      solanaAddress: SOLANA,
      archAddress: null,
      paused: false,
    });
    const venue = new FakeVenue();
    const { desk } = deskOf(store, venue);
    await desk.open(() => undefined);
    const work = desk.workOf(REF);

    expect([await work.send(), await work.manage(), await work.reconcile()]).toEqual([false, false, false]);
    expect(venue.accounts).toEqual([]);
  });

  it('a venue that does not answer does not hold up the orders of another', async () => {
    const store = new MemoryStore();
    withBothAddresses(store);
    const first = new FakeVenue();
    const stuck = new SecondVenue();
    stuck.account = () => new Promise(() => undefined);
    const desks = [deskOf(store, stuck).desk, deskOf(store, first).desk];
    await Promise.all(desks.map((desk) => desk.open(() => undefined)));
    const { supervisor, idle } = supervise(desks);
    await supervisor.claim();
    const order = store.add(marketBuy('0.001', '101000'));

    supervisor.wake(REF.walletId);
    await idle(HYPERLIQUID_VENUE.slug);

    expect(store.status(order)).toBe('open');
  });

  it('reads again only the venue whose stream came back', async () => {
    const store = new MemoryStore();
    withBothAddresses(store);
    const first = new FakeVenue();
    const second = new SecondVenue();
    const [here, there] = [deskOf(store, first), deskOf(store, second)];
    const { supervisor, idle } = supervise([here.desk, there.desk]);
    for (const { desk } of [here, there]) {
      await desk.open(() => {
        supervisor.reconcileVenue(desk.deps.info.slug);
      });
    }
    await supervisor.claim();
    await Promise.all([idle(HYPERLIQUID_VENUE.slug), idle(PACIFICA_VENUE.slug)]);
    const before = [first.accounts.length, second.accounts.length];

    there.stream.breakAndReturn();
    await Promise.all([idle(HYPERLIQUID_VENUE.slug), idle(PACIFICA_VENUE.slug)]);

    expect([first.accounts.length, second.accounts.length]).toEqual([before[0], (before[1] ?? 0) + 1]);
  });

  describe('with a venue down at start', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('starts without it, does nothing there, and serves it once it answers', async () => {
      const store = new MemoryStore();
      const venue = new FakeVenue();
      let markets: () => Promise<readonly Instrument[]> = () => Promise.reject(new Error('down'));
      venue.instruments = () => markets();
      const { desk, stream } = deskOf(store, venue);
      let back = 0;
      await desk.open(() => (back += 1));
      const order = store.add(marketBuy('0.001', '101000'));

      expect(desk.ready).toBe(false);
      expect(await desk.workOf(REF).send()).toBe(false);
      expect(store.status(order)).toBe('pending');

      await vi.advanceTimersByTimeAsync(1000);
      expect([desk.ready, back]).toEqual([false, 0]);

      markets = () => Promise.resolve([BTC_PERP]);
      await vi.advanceTimersByTimeAsync(1000);
      expect([desk.ready, back]).toEqual([true, 1]);
      expect(await desk.workOf(REF).send()).toBe(true);

      desk.close();
      expect(stream.listener).toBeUndefined();
    });

    it('does not try again once closed', async () => {
      const venue = new FakeVenue();
      let reads = 0;
      venue.instruments = () => {
        reads += 1;
        return Promise.reject(new Error('down'));
      };
      const { desk } = deskOf(new MemoryStore(), venue);
      await desk.open(() => undefined);
      desk.close();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reads).toBe(1);
    });
  });
});
