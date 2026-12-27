import { decimal, type DecimalString } from '../decimal.ts';
import { compareDecimals, roundDecimal, roundToSignificant } from '../decimal-math.ts';
import type { OrderType } from '../trading/order.ts';
import type { PositionChange, TradeCause } from '../trading/position-news.ts';
import { escapeHtml } from './html.ts';

/**
 * What happens on the venues' accounts of the managed wallets, told one message per fact (ADR 0055):
 * an order placed or moved, exits set or taken off, a position opened, changed or closed, an order
 * that ended without filling, USDC arrived from or to a venue.
 */

/** An exit in words: what it is, on how much, and where or when it acts. */
export interface ExitFacts {
  readonly what: TradeCause;
  readonly size: string;
  /** `at 49551`, `2% behind the price`, `on 2026-12-27 10:00 UTC`. */
  readonly how: string;
}

/**
 * An order placed on a managed wallet, with the one-time mandate that lets the signer sign it (ADR
 * 0042): told to every member, so an order nobody placed is noticed at once.
 */
export interface TradingOrderAlert {
  readonly kind: 'agents.trading.order';
  readonly data: {
    readonly wallet: string;
    readonly venue: string;
    /** `BTC`. */
    readonly market: string;
    readonly side: 'buy' | 'sell';
    readonly size: string;
    /** The most the order is worth, in USDC. */
    readonly notional: string;
    /** The price a limit order waits at; null for one at the market. */
    readonly limitPrice: string | null;
    readonly leverage: number | null;
    /** It takes the place of a waiting one, at another price (ADR 0053). */
    readonly moved: boolean;
    /** The exits placed with it. */
    readonly exits: readonly ExitFacts[];
  };
}

/** Exits of a position set, moved or taken off by hand. */
export interface TradingExitsAlert {
  readonly kind: 'agents.trading.exits';
  readonly data: {
    readonly stage: 'added' | 'moved' | 'removed';
    readonly wallet: string;
    readonly venue: string;
    readonly market: string;
    readonly exits: readonly ExitFacts[];
  };
}

/** The trades of an order changed a position. */
export interface TradingPositionAlert {
  readonly kind: 'agents.trading.position';
  readonly data: {
    readonly change: PositionChange;
    readonly side: 'long' | 'short';
    readonly wallet: string;
    readonly venue: string;
    readonly market: string;
    readonly size: string;
    readonly price: string;
    /** The size held after it. */
    readonly left: string;
    /** In USDC: see `PositionNews`. */
    readonly net: string | null;
    readonly leverage: number | null;
    readonly cause: TradeCause;
    /** The live bot that placed the order: `Trend following v1`. */
    readonly bot: string | null;
    /** While the order is still being filled: how much of it is done. */
    readonly filling: { readonly filled: string; readonly size: string } | null;
  };
}

/** An order that ended before it filled whole: refused, cancelled or expired. */
export interface TradingEndedAlert {
  readonly kind: 'agents.trading.ended';
  readonly data: {
    readonly outcome: 'rejected' | 'cancelled' | 'expired';
    readonly what: TradeCause;
    /** It would have closed a position, not opened one. */
    readonly closes: boolean;
    readonly wallet: string;
    readonly venue: string;
    readonly market: string;
    readonly side: 'buy' | 'sell';
    readonly size: string;
    readonly filled: string;
    readonly reason: string | null;
    readonly bot: string | null;
  };
}

/** USDC moved between a managed wallet and a venue: seen on the other side, or still on its way (ADR 0052). */
export interface VenueMoveAlert {
  readonly kind: 'agents.venue.move';
  readonly data: {
    readonly direction: 'deposit' | 'withdraw';
    /** `returned`: a withdrawal the venue's bridge did not pay; the money is on the venue's side. */
    readonly stage: 'arrived' | 'late' | 'returned';
    readonly wallet: string;
    readonly venue: string;
    readonly amount: string;
    readonly symbol: string;
    readonly network: string;
  };
}

export type VenueAccountAlert =
  TradingOrderAlert | TradingExitsAlert | TradingPositionAlert | TradingEndedAlert | VenueMoveAlert;

const CAUSES: Readonly<Record<TradeCause, string>> = {
  market: 'market order',
  limit: 'limit order',
  'take-profit': 'take profit',
  stop: 'stop loss',
  trailing: 'trailing stop',
  breakeven: 'break-even stop',
  'time-exit': 'closing time',
  flatten: 'flatten',
  guard: 'liquidation guard',
  liquidation: 'liquidated by the venue',
  adl: 'reduced by the venue (auto-deleveraging)',
};

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const percentOf = (bps: number): string => `${String(bps / 100)}%`;

/** Where or when an exit acts, in words. */
export function exitText(type: OrderType): string {
  switch (type.kind) {
    case 'limit':
      return `at ${type.price}`;
    case 'market':
    case 'twap':
      return 'at the market';
    case 'trigger':
      return `at ${type.triggerPrice}`;
    case 'trailing': {
      const { distance, activationPrice } = type;
      const behind = distance.unit === 'bps' ? percentOf(distance.value) : `${distance.value} USDC`;
      const from = activationPrice === null ? '' : `, from ${activationPrice}`;
      return `${behind} behind the best price${from}`;
    }
    case 'breakeven':
      return `once it gains ${percentOf(type.afterGainBps)}`;
    case 'time-exit':
      return `on ${type.at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

/** An average price has as many digits as anyone reads. */
export function shownPrice(price: DecimalString): string {
  return roundToSignificant(price, 7, 8, 'down');
}

/** `+0.61 USDC`; to the cent, or finer under ten cents. */
export function resultText(net: string): string {
  const value = decimal(net);
  const small = compareDecimals(value, decimal('0.1')) < 0 && compareDecimals(value, decimal('-0.1')) > 0;
  const rounded = roundDecimal(value, small ? 4 : 2);
  const sign = compareDecimals(rounded, decimal('0')) > 0 ? '+' : '';
  return `${sign}${rounded.replace('-', '−')} USDC`;
}

function exitLines(exits: readonly ExitFacts[], market: string): string[] {
  return exits.map(({ what, size, how }) =>
    escapeHtml(`• ${what === 'limit' ? 'Limit close' : capitalize(CAUSES[what])}: ${size} ${market} ${how}`),
  );
}

const NOT_YOU = 'If it was not you, pause Agents.';

function orderLines(data: TradingOrderAlert['data']): readonly string[] {
  const { wallet, venue, market, side, size, notional, limitPrice, leverage, moved, exits } = data;
  const how = limitPrice === null ? 'at the market' : `limit ${limitPrice}`;
  const what = `${side} ${size} ${market}, ${how}`;
  const headline = moved ? `✏️ Order moved: ${what}` : `📝 New order: ${what}`;
  const lever = leverage === null ? '' : `, ${String(leverage)}x`;
  return [
    `<b>${escapeHtml(headline)}</b>`,
    escapeHtml(`Wallet ${wallet} on ${venue}, worth up to ${notional} USDC${lever}. ${NOT_YOU}`),
    ...exitLines(exits, market),
  ];
}

const EXIT_HEADLINES = {
  added: '🛡 Exits set on',
  moved: '✏️ Exit moved on',
  removed: '⚠️ Exits taken off',
} as const;

function exitsLines({ stage, wallet, venue, market, exits }: TradingExitsAlert['data']): readonly string[] {
  return [
    `<b>${EXIT_HEADLINES[stage]} ${escapeHtml(market)}</b>`,
    escapeHtml(`Wallet ${wallet} on ${venue}. ${NOT_YOU}`),
    ...exitLines(exits, market),
  ];
}

function positionHeadline({ change, side, market, net }: TradingPositionAlert['data']): string {
  const what = `${capitalize(side)} ${market}`;
  const result = net === null ? '' : `: ${resultText(net)}`;
  switch (change) {
    case 'opened':
      return `${side === 'long' ? '📈' : '📉'} ${what} opened`;
    case 'increased':
      return `➕ ${what} increased`;
    case 'reduced':
      return `➖ ${what} reduced${result}`;
    case 'closed': {
      const won = net !== null && compareDecimals(decimal(net), decimal('0')) >= 0;
      return `${won ? '✅' : '🔻'} ${what} closed${result}`;
    }
    case 'reversed':
      return `🔄 ${market} turned ${side}`;
  }
}

/** What is held now, and what the result in the headline counts. */
function positionNote({ change, market, left, net }: TradingPositionAlert['data']): string | null {
  switch (change) {
    case 'opened':
      return null;
    case 'increased':
      return `Now ${left} ${market}.`;
    case 'reduced':
      return `${left} ${market} left. The result is of the part closed, after its fees.`;
    case 'closed':
      return 'The result is of the whole position, fees and funding included.';
    case 'reversed':
      return `Now ${left} ${market}. The position before ended at ${resultText(net ?? '0')}.`;
  }
}

function positionLines(data: TradingPositionAlert['data']): readonly string[] {
  const { wallet, venue, market, size, price, leverage, cause, bot, filling, change } = data;
  const by = bot === null ? capitalize(CAUSES[cause]) : `Bot ${bot}, ${CAUSES[cause]}`;
  const lever = leverage === null || change === 'closed' || change === 'reduced' ? '' : `, ${String(leverage)}x`;
  const note = positionNote(data);
  return [
    `<b>${escapeHtml(positionHeadline(data))}</b>`,
    escapeHtml(`${by}: ${size} ${market} at ${price}${lever}. Wallet ${wallet} on ${venue}.`),
    ...(note === null ? [] : [escapeHtml(note)]),
    ...(filling === null ? [] : [escapeHtml(`Still filling: ${filling.filled} of ${filling.size} so far.`)]),
  ];
}

const headline = (icon: string, text: string): string => `<b>${icon} ${escapeHtml(text)}</b>`;

const ENDINGS = { rejected: '❌', cancelled: '🚫', expired: '⌛' } as const;

function endedLines(data: TradingEndedAlert['data']): readonly string[] {
  const { outcome, what, closes, wallet, venue, market, side, size, filled, reason, bot } = data;
  const done = compareDecimals(decimal(filled), decimal('0')) > 0;
  const by = bot === null ? '' : ` of bot ${bot}`;
  const why = reason === null ? '' : `: ${reason}`;
  return [
    headline(ENDINGS[outcome], `${capitalize(CAUSES[what])}${by} on ${market} ${outcome}`),
    escapeHtml(`${capitalize(side)} ${size} ${market}, wallet ${wallet} on ${venue}${why}.`),
    ...(done ? [escapeHtml(`${filled} ${market} had filled before.`)] : []),
    ...(closes ? ['It would have closed the position, or part of it: check it.'] : []),
  ];
}

function moveLines(data: VenueMoveAlert['data']): readonly string[] {
  const { direction, stage, wallet, venue, amount, symbol, network } = data;
  const what = `${amount} ${symbol}`;
  if (stage === 'late') {
    const where = direction === 'deposit' ? `to ${venue}` : `from ${venue}`;
    return [
      headline('⏳', `${what} ${where} not arrived yet`),
      escapeHtml(`Wallet ${wallet}, on ${network}: it is taking longer than usual. The app keeps looking for it.`),
    ];
  }
  if (stage === 'returned') {
    return [
      headline('↩️', `${what} from ${venue} came back`),
      escapeHtml(`Wallet ${wallet}: the withdrawal to ${network} was not paid, and the money is still on ${venue}.`),
    ];
  }
  if (direction === 'deposit') {
    return [
      headline('✅', `${what} credited on ${venue}`),
      escapeHtml(`Deposit from wallet ${wallet}, through ${network}.`),
    ];
  }
  return [
    headline('✅', `${what} arrived from ${venue}`),
    escapeHtml(`Withdrawal of wallet ${wallet}, on ${network}.`),
  ];
}

export function isVenueAccountAlert(alert: { readonly kind: string }): alert is VenueAccountAlert {
  return VENUE_ACCOUNT_KINDS.has(alert.kind);
}

const VENUE_ACCOUNT_KINDS: ReadonlySet<string> = new Set<VenueAccountAlert['kind']>([
  'agents.trading.order',
  'agents.trading.exits',
  'agents.trading.position',
  'agents.trading.ended',
  'agents.venue.move',
]);

/** The lines of a message, every fact escaped. */
export function venueAccountLines(alert: VenueAccountAlert): readonly string[] {
  switch (alert.kind) {
    case 'agents.trading.order':
      return orderLines(alert.data);
    case 'agents.trading.exits':
      return exitsLines(alert.data);
    case 'agents.trading.position':
      return positionLines(alert.data);
    case 'agents.trading.ended':
      return endedLines(alert.data);
    case 'agents.venue.move':
      return moveLines(alert.data);
  }
}
