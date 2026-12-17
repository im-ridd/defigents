import type { DecimalString } from '@defigents/core';
import type { BotTrade } from '@defigents/strategies';
import type { WalletRef } from '../store.ts';

/**
 * What the engine keeps of its bots (Agents 4-6): which run on a wallet, their memory, the trades
 * they closed, their equity hour by hour and what they did. Inside the wallet's workspace.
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
  /** Its memory, null before the engine first saved it. */
  readonly state: unknown;
  readonly createdAt: Date;
}

export type BotEventKind = 'opened' | 'closed' | 'blocked' | 'refused' | 'unfilled' | 'missed' | 'error' | 'stopped';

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

export interface BotStore {
  /**
   * The wallet's bots that run or are paused, and the stopped ones whose paper position is still
   * open (the engine closes it).
   */
  bots(ref: WalletRef): Promise<StoredBot[]>;
  save(ref: WalletRef, botId: string, write: BotWrite): Promise<void>;
  /** Stops a bot that cannot go on (its strategy or its market is gone), with the reason. */
  stop(ref: WalletRef, botId: string, reason: string): Promise<void>;
}
