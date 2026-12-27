import {
  DEFAULT_MANAGED_OPTIONS,
  openingLimit,
  type ManagedOptions,
  type MarketStream,
  type TradingVenue,
  type VenueAdapter,
} from '@defigents/core';
import type { TraderDeps } from './deps.ts';
import { ExitManager } from './exits.ts';
import { Flattener } from './flatten.ts';
import { LiquidationGuardian } from './guard.ts';
import { errorText, log } from './log.ts';
import { InstrumentBook, PriceBoard } from './market.ts';
import { Reconciler } from './reconciler.ts';
import { eachOf, type WalletWork } from './runner.ts';
import { OrderSender } from './sender.ts';
import type { KeySigner } from './signer-client.ts';
import { StopWatch } from './stop-watch.ts';
import type { WalletRef } from './store.ts';
import { TrailBoard } from './trail-board.ts';
import { KeyKeeper, type KeyKeeperDeps, type VenueKeys } from './trading-key.ts';

/**
 * One venue as the engine serves it (ADR 0049): its adapter, its markets, its price stream and the
 * work each wallet has there. Every venue has its own desk and shares nothing with the others but
 * the store and the signer, so one that is slow or down does not stop them.
 */

/** A venue that cannot be read at start is tried again this often; the others work meanwhile. */
const RETRY_MS = 30_000;

/** What every desk has in common. */
export type DeskShared = Pick<TraderDeps, 'store' | 'signer' | 'limits' | 'now'>;

export interface VenueDeskOptions extends DeskShared {
  readonly info: TradingVenue;
  readonly venue: VenueAdapter;
  readonly stream: MarketStream;
  readonly retryMs?: number;
  /** Where the trading keys expire: who tells and changes them, and who signs a longer life. */
  readonly keys?: VenueKeys;
  readonly keySigner?: KeySigner;
}

/** A trailing stop is the venue's own where it has one; stops the engine moves go no faster than it takes. */
function managedOptionsOf({ features }: VenueAdapter): ManagedOptions {
  const { stopMovesPerHour, trailing } = features;
  const options = { ...DEFAULT_MANAGED_OPTIONS, trailing };
  if (stopMovesPerHour === null) return options;
  const { minMoveIntervalMs } = options;
  return {
    ...options,
    minMoveIntervalMs: Math.max(minMoveIntervalMs, Math.ceil(3_600_000 / stopMovesPerHour)),
  };
}

/** The wallet's bots that trade on the venue. */
export interface DeskBots {
  reloadSoon(): void;
  /** True when a live bot placed orders or asked for cancels. */
  run(): Promise<boolean>;
}

export class VenueDesk {
  readonly deps: TraderDeps;
  readonly #stream: MarketStream;
  readonly #retryMs: number;
  readonly #keyWork: Pick<KeyKeeperDeps, 'keys' | 'keySigner'> | undefined;
  #onBack: () => void = () => undefined;
  #stopStream: (() => void) | undefined;
  #retry: NodeJS.Timeout | undefined;
  #closed = false;

  constructor(options: VenueDeskOptions) {
    const { info, venue, stream, store, signer, limits, now } = options;
    const instruments = new InstrumentBook(venue);
    const prices = new PriceBoard({
      markets: () => instruments.markets(),
      onReconnect: () => {
        this.#onBack();
      },
    });
    const own = { ...limits, maxOrderNotional: openingLimit(info, limits.maxOrderNotional) };
    this.deps = { store, venue, info, signer, instruments, prices, limits: own, now };
    this.#stream = stream;
    this.#retryMs = options.retryMs ?? RETRY_MS;
    const { keys, keySigner } = options;
    this.#keyWork = keys && keySigner ? { keys, keySigner } : undefined;
  }

  /** Its markets are known and its prices are followed: until then nothing is done there. */
  get ready(): boolean {
    return this.#stopStream !== undefined;
  }

  /**
   * Reads the markets, then follows their prices. `onBack` is called when the stream comes back
   * after a gap, and when a venue that did not answer at first does: every wallet reads it again.
   */
  async open(onBack: () => void): Promise<void> {
    this.#onBack = onBack;
    await this.#load();
  }

  async #load(): Promise<void> {
    try {
      await this.deps.instruments.refresh();
    } catch (error) {
      if (this.#closed) return;
      log.warn('venue not read at start, tried again', { venue: this.deps.info.slug, error: errorText(error) });
      this.#retry = setTimeout(() => void this.#loadAgain(), this.#retryMs);
      return;
    }
    if (!this.#closed) this.#stopStream = this.#stream.listen(this.deps.prices);
  }

  async #loadAgain(): Promise<void> {
    await this.#load();
    if (this.ready) this.#onBack();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#retry);
    this.#stopStream?.();
  }

  /** What the engine does for one wallet on this venue. */
  workOf(ref: WalletRef, bots?: DeskBots): WalletWork {
    const { deps } = this;
    const sender = new OrderSender(deps, ref);
    const trails = new TrailBoard();
    const reconciler = new Reconciler(deps, ref, trails);
    const exits = new ExitManager(deps, ref, managedOptionsOf(deps.venue), trails);
    const flattener = new Flattener(deps, ref);
    const guard = new LiquidationGuardian(deps, ref);
    const at = { walletId: ref.walletId, venue: deps.info.slug };
    const sending = [() => flattener.run(), () => sender.sendCancels(), () => sender.sendPending()];
    const { sureStops, trailing } = deps.venue.features;
    const stops = sureStops && trailing === null ? undefined : new StopWatch(deps, ref, trails);
    const keeper = this.#keyWork && new KeyKeeper({ ...deps, ...this.#keyWork }, ref);
    const managing = [
      () => guard.run(),
      ...(stops ? [() => stops.run()] : []),
      () => exits.run(),
      ...(bots ? [() => bots.run()] : []),
      ...(keeper ? [() => keeper.run().then(() => false)] : []),
    ];
    const whenReady = (work: () => Promise<boolean>) => (): Promise<boolean> =>
      this.ready ? work() : Promise.resolve(false);
    return {
      // A flatten places its closes and asks its cancels first: they leave in the same round.
      send: whenReady(() => {
        bots?.reloadSoon();
        return eachOf(at, 'send', sending);
      }),
      manage: whenReady(() => eachOf(at, 'manage', managing)),
      reconcile: whenReady(() => reconciler.run()),
    };
  }
}
