import type { AssetId } from '@defigents/core';
import type { BotTrade } from '@defigents/strategies';
import type { Mark } from '../market.ts';
import type { BotEvent, BotEventKind } from './bot-store.ts';
import type { RunningBot } from './running-bot.ts';

/** What paper and live bots tell alike: their events, their closed trades, the price they follow. */

/** A bar's orders go out only this soon after its close: later the price that decided is gone. */
export const FRESH_MS = 10 * 60_000;
/** A price older than this is not followed: the exits wait for a fresh one. */
export const MARK_AGE_MS = 15_000;

type Bot = Pick<RunningBot, 'unsaved' | 'params' | 'market'>;

export function event(
  bot: Pick<RunningBot, 'unsaved'>,
  kind: BotEventKind,
  message: string,
  details: Record<string, unknown>,
  at: number,
): void {
  const record: BotEvent = { kind, message, details, at: new Date(at) };
  bot.unsaved.events.push(record);
  bot.unsaved.urgent = true;
}

export const sideWord = (side: 'long' | 'short'): string => (side === 'long' ? 'Long' : 'Short');

export function recordTrade(bot: Bot, trade: BotTrade): void {
  bot.unsaved.trades.push(trade);
  bot.unsaved.changed = true;
  event(
    bot,
    'closed',
    `${sideWord(trade.side)} ${trade.size} ${bot.params.market} closed at ${trade.exitPrice} (${trade.reason}), net ${trade.net}`,
    { side: trade.side, size: trade.size, exitPrice: trade.exitPrice, reason: trade.reason, net: trade.net },
    trade.closedAt,
  );
}

export function freshMark(
  bot: Pick<RunningBot, 'market'>,
  mark: (market: AssetId) => Mark | null,
  now: number,
): Mark | null {
  const found = mark(bot.market);
  return found !== null && now - found.at.getTime() <= MARK_AGE_MS ? found : null;
}

/** The strategy and its version, as alerts name it. */
export function strategyName(bot: Pick<RunningBot, 'compiled'>): string {
  const { definition } = bot.compiled;
  return `${definition.name} v${String(definition.version)}`;
}
