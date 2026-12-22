import type { BotPlannedEntry, BotPositionView, BotTradeView, BotView } from '@defigents/api-contract';
import type { ChartLevel } from './price-chart.ts';

/** What the Bot lab shows of its bots: totals, the prices they wait for, the lines and marks of their chart. */

export interface BotTotals {
  readonly bots: number;
  readonly holding: number;
  /** Closed positions. */
  readonly trades: number;
  /** In USDC; display only. */
  readonly result: number;
}

export function botTotals(bots: readonly BotView[]): BotTotals {
  return {
    bots: bots.length,
    holding: bots.filter((b) => b.position !== null).length,
    trades: bots.reduce((sum, b) => sum + b.trades, 0),
    result: bots.reduce((sum, b) => sum + Number(b.result ?? 0), 0),
  };
}

export interface StrategyBots {
  readonly key: string;
  readonly name: string;
  readonly bots: readonly BotView[];
}

/** The bots of each strategy together, by market, so the same strategy's markets sit side by side. */
export function byStrategy(bots: readonly BotView[]): StrategyBots[] {
  const groups = Map.groupBy(bots, (b) => `${b.strategy}@${String(b.version)}`);
  return [...groups]
    .map(([key, group]) => ({
      key,
      name: group[0]?.strategyName ?? key,
      bots: group.toSorted((a, b) => a.params.market.localeCompare(b.params.market, 'en')),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** How far `price` is from the price now, in percent (+ above it); null without a price now. */
export function awayPercent(price: string, now: string | null): number | null {
  const from = Number(now);
  if (now === null || from <= 0) return null;
  return (Number(price) / from - 1) * 100;
}

export interface WaitingEntry {
  readonly side: 'long' | 'short';
  /** Null when no single price decides the entry. */
  readonly price: string | null;
  readonly away: number | null;
  readonly note: string;
}

function entryNote(side: 'long' | 'short', entry: BotPlannedEntry, away: number | null): string {
  if (entry.clear === false) return 'The trend is against it';
  const passed = away !== null && (side === 'long' ? away < 0 : away > 0);
  if (entry.price !== null && passed) return 'Reached: it opens if the candle closes there';
  return entry.clear === true ? 'The trend agrees' : 'Checked at each close';
}

/** The entries a flat, running bot waits for. */
export function waitingEntries(bot: BotView): WaitingEntry[] {
  if (bot.position !== null || bot.status !== 'running' || bot.plan === null) return [];
  const { plan, price } = bot;
  return (['long', 'short'] as const).flatMap((side) => {
    const entry = plan[side];
    if (entry === null) return [];
    const away = entry.price === null ? null : awayPercent(entry.price, price);
    return [{ side, price: entry.price, away, note: entryNote(side, entry, away) }];
  });
}

/** The close at which the strategy leaves the position it holds. */
export function exitPrice(bot: BotView): string | null {
  if (bot.position === null || bot.plan === null) return null;
  return bot.position.side === 'long' ? bot.plan.exitLong : bot.plan.exitShort;
}

/** The lines of the bot's chart: its position with its exits, or the entries it waits for. */
export function botLevels(bot: BotView): ChartLevel[] {
  const { position } = bot;
  if (position === null) {
    return waitingEntries(bot).flatMap(({ side, price }): ChartLevel[] => {
      if (price === null) return [];
      return side === 'long'
        ? [{ kind: 'entry-long', label: 'Buy above', price: Number(price) }]
        : [{ kind: 'entry-short', label: 'Sell below', price: Number(price) }];
    });
  }
  const exit = exitPrice(bot);
  return [
    { kind: 'entry', label: position.side === 'long' ? 'Long from' : 'Short from', price: Number(position.entryPrice) },
    ...(position.stop === null ? [] : [{ kind: 'stop' as const, label: 'Stop', price: Number(position.stop) }]),
    ...(exit === null ? [] : [{ kind: 'exit' as const, label: 'Exit', price: Number(exit) }]),
  ];
}

export interface ChartMark {
  /** The candle it happened in. */
  readonly index: number;
  readonly price: number;
  readonly kind: 'long' | 'short' | 'close';
}

function candleAt(starts: readonly number[], iso: string): number | null {
  const time = Date.parse(iso);
  const first = starts[0];
  if (first === undefined || time < first) return null;
  return starts.findLastIndex((start) => start <= time);
}

/** Where the bot opened and closed, on the candles shown. */
export function tradeMarks(
  candles: readonly { ts: string }[],
  trades: readonly Pick<BotTradeView, 'side' | 'openedAt' | 'closedAt' | 'entryPrice' | 'exitPrice'>[],
  position: BotPositionView | null,
): ChartMark[] {
  const starts = candles.map((c) => Date.parse(c.ts));
  const mark = (iso: string, price: string, kind: ChartMark['kind']): ChartMark[] => {
    const index = candleAt(starts, iso);
    return index === null ? [] : [{ index, price: Number(price), kind }];
  };
  return [
    ...trades.flatMap((t) => [...mark(t.openedAt, t.entryPrice, t.side), ...mark(t.closedAt, t.exitPrice, 'close')]),
    ...(position === null ? [] : mark(position.openedAt, position.entryPrice, position.side)),
  ];
}
