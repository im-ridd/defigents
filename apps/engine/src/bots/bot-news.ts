import { resultText, shownPrice, type TradingVenue } from '@defigents/core';
import type { BotTrade, ExitReason } from '@defigents/strategies';
import { sideWord, strategyName } from './bot-events.ts';
import type { BotAlertAsk, BotEvent, PaperNotice } from './bot-store.ts';
import type { LiveRunning, PaperRunning, RunningBot } from './running-bot.ts';

/**
 * What the members are told of what a bot did, when it is saved (ADR 0055). A paper bot's positions
 * live only in its books: they are told here, as simulated. A live bot's are told from the wallet's
 * trades; here only the entries it wanted and did not send. What waits for the next candle (an entry
 * a paper bot could not open) stays in the bot's log.
 */

const DAY_S = 86_400;
const ERROR_COOLDOWN_S = 6 * 3600;
/** An event is written once: its message, too. */
const ONCE_S = 30 * DAY_S;

const CLOSED_BY: Readonly<Record<ExitReason, string>> = {
  stop: 'stop loss',
  'take-profit': 'take profit',
  trailing: 'trailing stop',
  breakeven: 'break-even stop',
  time: 'held long enough',
  exit: 'the strategy left',
  reverse: 'the strategy turned',
  liquidation: 'liquidated',
  end: 'end of the test',
  stopped: 'the bot was stopped',
  manual: 'closed by hand',
  flatten: 'flatten',
  guard: 'liquidation guard',
};

function closedText(bot: PaperRunning, { side, size, exitPrice, reason, net }: BotTrade): string {
  const what = `${sideWord(side)} ${size} ${bot.params.market}`;
  return `${what} closed at ${shownPrice(exitPrice)} (${CLOSED_BY[reason]}): ${resultText(net)}`;
}

/** The words, the key and how long the same is not repeated; null for what stays in the log. */
function paperNews(
  bot: PaperRunning,
  { kind, message, details, at }: BotEvent,
  trades: BotTrade[],
): { stage: PaperNotice['stage']; text: string; key: string; cooldownSeconds: number } | null {
  const once = { key: String(at.getTime()), cooldownSeconds: ONCE_S };
  switch (kind) {
    case 'opened':
      return { stage: 'opened', text: message, ...once };
    case 'closed': {
      // Each closed trade is written with its event, in the same order.
      const trade = trades.shift();
      return { stage: 'closed', text: trade === undefined ? message : closedText(bot, trade), ...once };
    }
    case 'blocked':
      return { stage: 'blocked', text: message, key: String(details.reason), cooldownSeconds: DAY_S };
    case 'error':
      return { stage: 'error', text: message, key: String(details.code), cooldownSeconds: ERROR_COOLDOWN_S };
    case 'placed':
    case 'refused':
    case 'unfilled':
    case 'missed':
    case 'paused':
    case 'stopped':
      return null;
  }
}

export function paperNotice(
  bot: Pick<PaperRunning, 'compiled' | 'params'>,
  venue: TradingVenue,
  stage: PaperNotice['stage'],
  text: string,
): PaperNotice {
  return { stage, strategy: strategyName(bot), market: bot.params.market, venue: venue.name, text };
}

function ofPaper(bot: PaperRunning, venue: TradingVenue): BotAlertAsk[] {
  const trades = [...bot.unsaved.trades];
  return bot.unsaved.events.flatMap((event) => {
    const news = paperNews(bot, event, trades);
    if (news === null) return [];
    const { stage, text, key, cooldownSeconds } = news;
    const dedupKey = `paper-bot:${bot.id}:${stage}:${key}`;
    return [{ notice: paperNotice(bot, venue, stage, text), once: { dedupKey, cooldownSeconds } }];
  });
}

/** An entry that reached the venue ends as an order, and that is told as one. */
const neverSent = ({ kind, details }: BotEvent): boolean =>
  (kind === 'refused' && details.orderId === undefined) || kind === 'missed';

function ofLive(bot: LiveRunning): BotAlertAsk[] {
  return bot.unsaved.events.filter(neverSent).map(({ message, at }) => ({
    notice: {
      stage: 'skipped' as const,
      strategy: strategyName(bot),
      market: bot.params.market,
      reason: `${message}.`,
    },
    once: { dedupKey: `bot-skipped:${bot.id}:${String(at.getTime())}`, cooldownSeconds: ONCE_S },
  }));
}

/** The messages of what is about to be saved, in the order it happened. */
export function botNews(bot: RunningBot, venue: TradingVenue): readonly BotAlertAsk[] {
  return bot.mode === 'paper' ? ofPaper(bot, venue) : ofLive(bot);
}
