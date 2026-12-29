import type {
  BotMode,
  BotPlannedEntry,
  BotPositionView,
  BotsResponse,
  BotTradeView,
  BotView,
  ManagedWalletView,
} from '@defigents/api-contract';
import type { ChartLevel } from './price-chart.ts';

/** What the pages show of the bots: totals, the prices they wait for, the lines and marks of their chart. */

export interface ModeTotals {
  /** Those not stopped. */
  readonly active: number;
  /** All of them, the stopped ones included. */
  readonly bots: number;
  /** In USDC, since midnight UTC and since each bot started; display only. */
  readonly today: number;
  readonly total: number;
}

/** The bots of one mode together: real and simulated money are never added up. */
export function modeTotals(bots: readonly BotView[], mode: BotMode): ModeTotals {
  const own = bots.filter((b) => b.mode === mode);
  return {
    active: own.filter((b) => b.status !== 'stopped').length,
    bots: own.length,
    today: own.reduce((sum, b) => sum + Number(b.today ?? 0), 0),
    total: own.reduce((sum, b) => sum + Number(b.result ?? 0), 0),
  };
}

/** Those not stopped, of one wallet when given; the ones with real funds first. */
export function activeBots(bots: readonly BotView[], walletId?: string): BotView[] {
  const active = bots.filter((b) => b.status !== 'stopped' && (walletId === undefined || b.walletId === walletId));
  return [...active.filter((b) => b.mode === 'live'), ...active.filter((b) => b.mode === 'paper')];
}

/** The simulated bots that are paused: those that can start again now, and how many wait for their wallet. */
export function pausedPaperBots(
  bots: readonly BotView[],
  { agentsPaused, wallets }: { agentsPaused: boolean; wallets: readonly Pick<ManagedWalletView, 'id' | 'pausedAt'>[] },
): { ready: BotView[]; held: number } {
  const paused = bots.filter((b) => b.mode === 'paper' && b.status === 'paused');
  const stopped = new Set(wallets.filter((w) => w.pausedAt !== null).map((w) => w.id));
  // The engine pauses again at once a bot resumed while its wallet is still paused.
  const ready = agentsPaused ? [] : paused.filter((b) => !stopped.has(b.walletId));
  return { ready, held: paused.length - ready.length };
}

/** "1 live bot · 3 paper bots": those not stopped; empty without any. */
export function botCount(bots: readonly BotView[]): string {
  return (['live', 'paper'] as const)
    .flatMap((mode) => {
      const { active } = modeTotals(bots, mode);
      return active === 0 ? [] : [`${String(active)} ${mode} ${active === 1 ? 'bot' : 'bots'}`];
    })
    .join(' · ');
}

/**
 * Whether one of the operator's bots is a trial: simulated money on a strategy nobody else may use.
 * Trials show in the Lab only; anyone else's bots never are, whatever became of their strategy.
 */
export function onTrial(bot: BotView, strategies: BotsResponse['strategies']): boolean {
  const strategy = strategies.find((s) => s.id === bot.strategy && s.version === bot.version);
  return bot.mode === 'paper' && strategy?.stage !== 'published';
}

/** Before the end the user is told to renew the mandate this long, as the engine's alerts do. */
const RENEW_MS = 7 * 86_400_000;

/** Whether a live bot's mandate asks for a renewal: it is gone, or it ends within a week. */
export function mandateDue(bot: BotView, now: number = Date.now()): 'missing' | 'ending' | null {
  if (bot.mode !== 'live' || bot.status === 'stopped') return null;
  if (bot.mandate === null) return 'missing';
  const left = Date.parse(bot.mandate.expiresAt) - now;
  if (left <= 0) return 'missing';
  return left <= RENEW_MS ? 'ending' : null;
}

export interface EventLook {
  readonly label: string;
  readonly tone: 'good' | 'warn' | 'bad' | 'neutral';
}

const EVENTS: Readonly<Record<string, EventLook>> = {
  started: { label: 'Started', tone: 'good' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  paused: { label: 'Paused', tone: 'warn' },
  resumed: { label: 'Resumed', tone: 'good' },
  renewed: { label: 'Mandate renewed', tone: 'good' },
  placed: { label: 'Order sent', tone: 'neutral' },
  opened: { label: 'Opened', tone: 'good' },
  closed: { label: 'Closed', tone: 'neutral' },
  blocked: { label: 'Entry held back', tone: 'warn' },
  refused: { label: 'Entry refused', tone: 'warn' },
  unfilled: { label: 'Order not filled', tone: 'warn' },
  missed: { label: 'Candle missed', tone: 'warn' },
  error: { label: 'Problem', tone: 'bad' },
  retired: { label: 'Version retired', tone: 'warn' },
};

/** What a line of a bot's log is about. */
export function eventLook(kind: string): EventLook {
  return EVENTS[kind] ?? { label: kind, tone: 'neutral' };
}

/** A bot's page; `lab` when it is opened from the Lab, where its way back leads. */
export function botHref(id: string, lab: boolean): string {
  return `/agents/bot?id=${id}${lab ? '&from=lab' : ''}`;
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
  if (entry.waitsForBtc !== null) return `Opens nothing until Bitcoin is ${entry.waitsForBtc}`;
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
