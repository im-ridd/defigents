import { DomainError, type AssetId, type Instrument, type TradingVenue } from '@defigents/core';
import type { CostModel } from '@defigents/strategies';
import { errorText, log } from '../log.ts';
import type { Mark } from '../market.ts';
import type { EngineStore, VenueScope, WalletRef } from '../store.ts';
import { strategyName } from './bot-events.ts';
import { botNews, paperNotice } from './bot-news.ts';
import type { BotNotice, BotStore, PaperNotice, StoredBot } from './bot-store.ts';
import { liveRound, pauseLive, type LiveContext } from './live-steps.ts';
import type { BotMarketData } from './market-data.ts';
import { closeStopped, followPrice, markEquity, payFunding, stepBars, type PaperContext } from './paper-steps.ts';
import {
  BotMarketGoneError,
  nothingUnsaved,
  runningBot,
  type EngineLimits,
  type PaperRunning,
  type RunningBot,
} from './running-bot.ts';

/**
 * The bots of one managed wallet on one venue in the engine (Agents 4-6, 4-7, ADR 0042, 0054): read from the database
 * now and then and stepped at each candle close. A paper bot's position follows the live price in
 * its books every round; a live bot trades through the engine's orders. Their memory is saved after
 * every bar, fill and event, and at least every half minute while a position moves: after a restart
 * a bot resumes from it and catches up on the candles it missed before it acts again. Pausing
 * Agents (or the wallet) pauses the wallet's bots; a flatten pauses its live bot: neither starts
 * again on its own.
 */

const RELOAD_MS = 15_000;
const SAVE_EVERY_MS = 30_000;
/** A bot that failed waits this long before it tries again, and tells it at most once an hour. */
const RETRY_MS = 60_000;
const ERROR_EVENT_EVERY_MS = 3_600_000;
const ERROR_ALERT_COOLDOWN_S = 6 * 3600;
const RETIRED_TEXT =
  'This version of the strategy was retired: no new bot can start with it. This one goes on until you stop it';

export interface BotDeps {
  readonly store: BotStore;
  readonly data: BotMarketData;
  /** The venue they trade on, and its markets. */
  readonly venue: TradingVenue;
  readonly instrumentOf: (market: AssetId) => Promise<Instrument | undefined>;
  /** The price now of a market, of any venue the engine follows: the bots' own and their signals'. */
  readonly mark: (market: AssetId) => Mark | null;
  /** What a paper fill costs on the venue. */
  readonly costs: CostModel;
  readonly engine: EngineLimits;
  /** The platform's caps on what a live bot sends (the signer's). */
  readonly platform: Pick<EngineLimits, 'maxOrderNotional' | 'maxMarketExposure' | 'maxLeverage'>;
  /** The engine's orders, positions and wallet: what live bots trade through. */
  readonly orders: EngineStore;
  readonly scope: VenueScope;
  readonly now: () => number;
}

/** The market's symbol from the parameters the API wrote, for an alert about a bot that cannot load. */
function symbolOf(row: StoredBot): string {
  const params = row.params as { market?: unknown } | null;
  return typeof params?.market === 'string' ? params.market : row.market;
}

export class WalletBots {
  readonly #deps: BotDeps;
  readonly #ref: WalletRef;
  readonly #bots = new Map<string, RunningBot>();
  /** Bots that could not be loaded, and when to try again. */
  readonly #notBefore = new Map<string, number>();
  #reloadAt = 0;

  constructor(deps: BotDeps, ref: WalletRef) {
    this.#deps = deps;
    this.#ref = ref;
  }

  /** Reads the bots again at the next round (the API changed one). */
  reloadSoon(): void {
    this.#reloadAt = 0;
  }

  /** One round; true when a live bot placed orders or asked for cancels (a send follows). */
  async run(): Promise<boolean> {
    const now = this.#deps.now();
    if (now >= this.#reloadAt) {
      this.#reloadAt = now + RELOAD_MS;
      await this.#reload(now);
    }
    let acted = false;
    for (const bot of [...this.#bots.values()]) {
      if (now < bot.retryAt) continue;
      try {
        acted = (await this.#round(bot, now)) || acted;
      } catch (error) {
        await this.#failed(bot, now, error);
      }
    }
    return acted;
  }

  async #reload(now: number): Promise<void> {
    const rows = await this.#deps.store.bots(this.#ref, this.#deps.venue.venue);
    const ids = new Set(rows.map((r) => r.id));
    for (const id of this.#bots.keys()) if (!ids.has(id)) this.#bots.delete(id);
    for (const row of rows) {
      const found = this.#bots.get(row.id);
      if (found !== undefined) {
        found.status = row.status;
        await this.#rules(found);
        continue;
      }
      if (now < (this.#notBefore.get(row.id) ?? 0)) continue;
      await this.#load(row, now);
    }
    for (const row of rows) if (row.retiredUntold) await this.#tellRetired(row);
    if ([...this.#bots.values()].some((b) => b.status === 'running')) await this.#pauses(now);
  }

  /** Whether its market may still be opened; as last known while the venue does not answer. */
  async #rules(bot: RunningBot): Promise<void> {
    try {
      bot.closeOnly = (await this.#deps.instrumentOf(bot.market))?.closeOnly ?? null;
    } catch (error) {
      log.warn('bot market not read', { botId: bot.id, error: errorText(error) });
    }
  }

  /** The bot's strategy was retired: told once, in its log and to the members (Agents 4-8). */
  async #tellRetired(row: StoredBot): Promise<void> {
    const bot = this.#bots.get(row.id);
    // Not running here: stopped just now, or not loaded yet (told once it is).
    if (bot === undefined) return;
    const notice: BotNotice | PaperNotice =
      bot.mode === 'paper'
        ? paperNotice(bot, this.#deps.venue, 'retired', RETIRED_TEXT)
        : { stage: 'retired', strategy: strategyName(bot), market: symbolOf(row), reason: RETIRED_TEXT };
    try {
      await this.#deps.store.retired(this.#ref, row.id, RETIRED_TEXT, notice);
    } catch (error) {
      // Still untold: the next read tells it. The wallet's bots go on meanwhile.
      log.warn('bot retirement not told', {
        walletId: this.#ref.walletId,
        botId: row.id,
        error: errorText(error),
      });
    }
  }

  /** Agents (or the wallet) paused: its bots pause. A flatten: its live bot pauses. */
  async #pauses(now: number): Promise<void> {
    const { orders, scope } = this.#deps;
    const wallet = await orders.wallet(this.#ref);
    if (wallet === undefined) return;
    const flattening = wallet.paused ? false : (await orders.openFlatten(this.#ref, scope)) !== undefined;
    for (const bot of this.#bots.values()) {
      if (bot.status !== 'running') continue;
      if (wallet.paused) await this.#pause(bot, now, 'Agents or this wallet was paused', false);
      else if (flattening && bot.mode === 'live') await this.#pause(bot, now, 'The wallet is being flattened', true);
    }
  }

  async #pause(bot: RunningBot, now: number, reason: string, tell: boolean): Promise<void> {
    if (bot.mode === 'live') {
      await pauseLive(bot, this.#live(now), reason, tell ? 'paused' : null);
      return;
    }
    await this.#deps.store.pause(this.#ref, bot.id, reason, null);
    bot.status = 'paused';
  }

  async #load(row: StoredBot, now: number): Promise<void> {
    const deps = this.#deps;
    try {
      const bot = await runningBot(row, {
        venue: deps.venue,
        costs: deps.costs,
        instrumentOf: deps.instrumentOf,
        engine: deps.engine,
        platform: deps.platform,
        now,
      });
      await deps.data.follow(bot.signals, bot.timeframe, bot.compiled.warmupBars);
      const lastBar = bot.mode === 'paper' ? bot.paper.lastBar() : bot.live.lastBar();
      if (lastBar !== null) bot.lastCandle = deps.data.candleAt(bot.signals, bot.timeframe, lastBar);
      this.#bots.set(row.id, bot);
      this.#notBefore.delete(row.id);
    } catch (error) {
      if (error instanceof DomainError || error instanceof BotMarketGoneError) {
        const reason = `The bot cannot run: ${error.message}`;
        const what = { stage: 'stopped' as const, strategy: row.strategy, market: symbolOf(row) };
        const alert = row.mode === 'live' ? { ...what, reason } : { ...what, venue: deps.venue.name, text: reason };
        await deps.store.stop(this.#ref, row.id, reason, alert);
        log.warn('bot stopped', { walletId: this.#ref.walletId, botId: row.id, reason: error.message });
        return;
      }
      this.#notBefore.set(row.id, now + RETRY_MS);
      log.warn('bot load failed', { walletId: this.#ref.walletId, botId: row.id, error: errorText(error) });
    }
  }

  #live(now: number): LiveContext {
    const { store, orders, scope, venue, data, mark } = this.#deps;
    return { deps: { bots: store, orders, scope, venue, data, mark }, ref: this.#ref, now };
  }

  async #round(bot: RunningBot, now: number): Promise<boolean> {
    if (bot.mode === 'paper') {
      await this.#paperRound(bot, now);
      return false;
    }
    const acted = await liveRound(bot, this.#live(now));
    const finished = bot.status === 'stopped' && bot.live.finished;
    await this.#save(bot, now, finished);
    if (finished) this.#bots.delete(bot.id);
    return acted;
  }

  async #paperRound(bot: PaperRunning, now: number): Promise<void> {
    const context: PaperContext = { data: this.#deps.data, mark: this.#deps.mark, now };
    if (bot.status === 'stopped') {
      if (!closeStopped(bot, context)) return;
      await this.#save(bot, now, true);
      this.#bots.delete(bot.id);
      return;
    }
    if (bot.status === 'running') stepBars(bot, context);
    followPrice(bot, context);
    await payFunding(bot, context);
    markEquity(bot, context);
    await this.#save(bot, now, false);
  }

  async #save(bot: RunningBot, now: number, force: boolean): Promise<void> {
    const { unsaved } = bot;
    const due = unsaved.urgent || unsaved.equity !== null || (unsaved.changed && now - bot.savedAt >= SAVE_EVERY_MS);
    if (!force && !due) return;
    await this.#deps.store.save(this.#ref, bot.id, {
      state: bot.mode === 'paper' ? bot.paper.state() : bot.live.state(),
      trades: unsaved.trades,
      events: unsaved.events,
      equity: unsaved.equity,
      news: botNews(bot, this.#deps.venue),
    });
    Object.assign(unsaved, nothingUnsaved());
    bot.savedAt = now;
  }

  /**
   * A round that failed: what it changed in memory stays and is saved at the next one. An error the
   * bot cannot get past (a candle off its grid) is told as an event, at most once an hour, and to
   * the members (a paper bot's with the save).
   */
  async #failed(bot: RunningBot, now: number, error: unknown): Promise<void> {
    bot.retryAt = now + RETRY_MS;
    log.warn('bot round failed', { walletId: this.#ref.walletId, botId: bot.id, error: errorText(error) });
    if (!(error instanceof DomainError) || now - bot.lastErrorAt < ERROR_EVENT_EVERY_MS) return;
    bot.lastErrorAt = now;
    bot.unsaved.events.push({
      kind: 'error',
      message: error.message,
      details: { code: error.code },
      at: new Date(now),
    });
    bot.unsaved.urgent = true;
    try {
      await this.#save(bot, now, true);
      if (bot.mode === 'live') {
        await this.#deps.store.alert(this.#ref, {
          notice: { stage: 'error', strategy: strategyName(bot), market: bot.params.market, reason: error.message },
          once: { dedupKey: `bot-error:${bot.id}:${error.code}`, cooldownSeconds: ERROR_ALERT_COOLDOWN_S },
        });
      }
    } catch (saveError) {
      log.warn('bot save failed', { walletId: this.#ref.walletId, botId: bot.id, error: errorText(saveError) });
    }
  }
}
