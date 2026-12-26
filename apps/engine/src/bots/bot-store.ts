import type { AlertOnce } from '@defigents/db';
import type { BotAlert, ChainId, DecimalString, HistoryFill, HistoryFunding, OrderType } from '@defigents/core';
import type { BotTrade, MandateUse } from '@defigents/strategies';
import type { OrderOrigin, VenueScope, WalletRef } from '../store.ts';

/**
 * What the engine keeps of its bots (Agents 4-6, 4-7): which run on a wallet, their memory, the
 * trades they closed, their equity hour by hour and what they did; for a live bot also its fills,
 * its funding and its mandate. Inside the wallet's workspace.
 */

export type BotMode = 'paper' | 'live';
export type BotStatus = 'running' | 'paused' | 'stopped';

export interface StoredBot {
  readonly id: string;
  readonly strategy: string;
  readonly version: number;
  /** CAIP-19 of the perp. */
  readonly market: string;
  /** The parameters as the API checked them (checked again at load). */
  readonly params: unknown;
  readonly mode: BotMode;
  readonly status: BotStatus;
  /** A live bot stopped with the kill switch's "close the position". */
  readonly closeOnStop: boolean;
  /** Its memory, null before the engine first saved it. */
  readonly state: unknown;
  readonly createdAt: Date;
  /** Its strategy's version was retired and the bot was not told yet (Agents 4-8). */
  readonly retiredUntold: boolean;
}

export type BotEventKind =
  'opened' | 'closed' | 'blocked' | 'refused' | 'unfilled' | 'missed' | 'error' | 'stopped' | 'paused' | 'placed';

export interface BotEvent {
  readonly kind: BotEventKind;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly at: Date;
}

export interface EquityPoint {
  /** Start of the hour. */
  readonly at: Date;
  readonly equity: DecimalString;
}

/** One save of a bot: its memory with what happened since the last one, in one transaction. */
export interface BotWrite {
  readonly state: unknown;
  readonly trades: readonly BotTrade[];
  readonly events: readonly BotEvent[];
  readonly equity: EquityPoint | null;
}

/** A bot alert without the wallet's name: the store adds it. */
export type BotNotice = Omit<BotAlert['data'], 'wallet'>;

export interface BotAlertAsk {
  readonly notice: BotNotice;
  readonly once: AlertOnce;
}

/** What an order of the wallet that a fill came from tells of the way it closed a position. */
export interface FillOrder {
  readonly origin: OrderOrigin;
  readonly type: OrderType['kind'];
  /** A trigger order's kind. */
  readonly trigger: 'stop' | 'take-profit' | null;
  /** The type of the managed exit it worked for (a trailing stop's stop). */
  readonly manager: OrderType['kind'] | null;
}

/** What a live bot reads each look: its fills, its funding and its mandate. */
export interface LiveData {
  readonly fills: readonly HistoryFill[];
  readonly funding: readonly HistoryFunding[];
  /** The orders the fills came from, by id. */
  readonly orders: ReadonlyMap<string, FillOrder>;
  /** Its mandate in force, with what its opening orders sent so far are worth; null without one. */
  readonly mandate: MandateUse | null;
}

export interface LiveDataRequest {
  readonly botId: string;
  readonly market: string;
  /** When the bot started: the fills before it are not its. */
  readonly since: Date;
}

export interface BotStore {
  /**
   * The wallet's bots on a venue that run or are paused, the stopped paper ones whose position is
   * still open (the engine closes it) and the stopped live ones the engine has not finished stopping.
   */
  bots(ref: WalletRef, venue: ChainId): Promise<StoredBot[]>;
  save(ref: WalletRef, botId: string, write: BotWrite): Promise<void>;
  /**
   * Stops a bot that cannot go on (its strategy or its market is gone), with the reason; a live
   * bot's mandate is revoked and the members told.
   */
  stop(ref: WalletRef, botId: string, reason: string, alert: BotNotice | null): Promise<void>;
  /** Pauses a running bot, with the reason as an event, and tells the members when asked. */
  pause(ref: WalletRef, botId: string, reason: string, alert: BotNotice | null): Promise<void>;
  /**
   * Tells once that the bot's strategy was retired: a line of its log, and the members for a live
   * bot. The bot goes on as it is.
   */
  retired(ref: WalletRef, botId: string, message: string, alert: BotNotice | null): Promise<void>;
  /** Tells the members, at most once per key and cooldown. */
  alert(ref: WalletRef, ask: BotAlertAsk): Promise<void>;
  liveData(ref: WalletRef, scope: VenueScope, request: LiveDataRequest): Promise<LiveData>;
}
