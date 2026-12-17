import { DomainError, type AssetId, type Instrument } from '@defigents/core';
import type { CostModel } from '@defigents/strategies';
import { errorText, log } from '../log.ts';
import type { Mark } from '../market.ts';
import type { WalletRef } from '../store.ts';
import type { BotStore, StoredBot } from './bot-store.ts';
import type { BotMarketData } from './market-data.ts';
import { closeStopped, followPrice, markEquity, payFunding, stepBars, type PaperContext } from './paper-steps.ts';
import { BotMarketGoneError, nothingUnsaved, runningBot, type RunningBot } from './running-bot.ts';

/**
 * The bots of one managed wallet in the engine (Agents 4-6, ADR 0042): read from the database now
 * and then, stepped at each candle close, their paper positions following the live price every
 * round. Their memory is saved after every bar, fill and event, and at least every half minute
 * while a position moves: after a restart a bot resumes from it and catches up on the candles it
 * missed before it acts again.
 */

const RELOAD_MS = 15_000;
const SAVE_EVERY_MS = 30_000;
/** A bot that failed waits this long before it tries again, and tells it at most once an hour. */
const RETRY_MS = 60_000;
const ERROR_EVENT_EVERY_MS = 3_600_000;

export interface BotDeps {
  readonly store: BotStore;
  readonly data: BotMarketData;
  readonly instrumentOf: (market: AssetId) => Promise<Instrument | undefined>;
  readonly mark: (market: AssetId) => Mark | null;
  readonly costs: CostModel;
  readonly engine: { readonly priceBandBps: number; readonly maxDataAgeMs: number };
  readonly now: () => number;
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

  /** One round. Never sends anything: paper bots fill in their books. */
  async run(): Promise<boolean> {
    const now = this.#deps.now();
    if (now >= this.#reloadAt) {
      this.#reloadAt = now + RELOAD_MS;
      await this.#reload(now);
    }
    for (const bot of [...this.#bots.values()]) {
      if (now < bot.retryAt) continue;
      try {
        await this.#round(bot, now);
      } catch (error) {
        await this.#failed(bot, now, error);
      }
    }
    return false;
  }

  async #reload(now: number): Promise<void> {
    const rows = await this.#deps.store.bots(this.#ref);
    const ids = new Set(rows.map((r) => r.id));
    for (const id of this.#bots.keys()) if (!ids.has(id)) this.#bots.delete(id);
    for (const row of rows) {
      const found = this.#bots.get(row.id);
      if (found !== undefined) {
        found.status = row.status;
        continue;
      }
      if (row.mode !== 'paper' || now < (this.#notBefore.get(row.id) ?? 0)) continue;
      await this.#load(row, now);
    }
  }

  async #load(row: StoredBot, now: number): Promise<void> {
    const deps = this.#deps;
    try {
      const bot = await runningBot(row, {
        costs: deps.costs,
        instrumentOf: deps.instrumentOf,
        engine: deps.engine,
        now,
      });
      await deps.data.follow(bot.market, bot.timeframe, bot.compiled.warmupBars);
      const lastBar = bot.paper.lastBar();
      if (lastBar !== null) bot.lastCandle = deps.data.candleAt(bot.market, bot.timeframe, lastBar);
      this.#bots.set(row.id, bot);
      this.#notBefore.delete(row.id);
    } catch (error) {
      if (error instanceof DomainError || error instanceof BotMarketGoneError) {
        await deps.store.stop(this.#ref, row.id, `The bot cannot run: ${error.message}`);
        log.warn('bot stopped', { walletId: this.#ref.walletId, botId: row.id, reason: error.message });
        return;
      }
      this.#notBefore.set(row.id, now + RETRY_MS);
      log.warn('bot load failed', { walletId: this.#ref.walletId, botId: row.id, error: errorText(error) });
    }
  }

  async #round(bot: RunningBot, now: number): Promise<void> {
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
      state: bot.paper.state(),
      trades: unsaved.trades,
      events: unsaved.events,
      equity: unsaved.equity,
    });
    Object.assign(unsaved, nothingUnsaved());
    bot.savedAt = now;
  }

  /**
   * A round that failed: what it changed in memory stays and is saved at the next one. An error the
   * bot cannot get past (a candle off its grid) is told as an event, at most once an hour.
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
    } catch (saveError) {
      log.warn('bot save failed', { walletId: this.#ref.walletId, botId: bot.id, error: errorText(saveError) });
    }
  }
}
