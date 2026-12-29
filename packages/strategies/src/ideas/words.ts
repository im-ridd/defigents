import type { PositionSide } from '../strategy/events.ts';
import { IDEA_RULES, type IdeaSignal } from './config.ts';
import type { IdeaPlan } from './idea.ts';
import type { IdeaFacts } from './signals.ts';

/**
 * An idea in words, the same on Telegram and in the app. What speaks for and against it is there to be read, not
 * a score: nobody has shown yet that it makes a signal better, but for the side of a range.
 */

export interface IdeaWords {
  /** `ETH broke out of its range`. */
  readonly headline: string;
  readonly what: string;
  readonly inFavour: readonly string[];
  readonly against: readonly string[];
  readonly plan: string;
  readonly past: string;
}

/** What is told of an idea: its plan, its facts, and how many ideas of the same side are open. */
export interface IdeaToTell {
  readonly signal: IdeaSignal;
  readonly plan: Pick<IdeaPlan, 'coin' | 'side' | 'entry' | 'at' | 'stop' | 'target'>;
  readonly facts: IdeaFacts;
  readonly othersOpen: number;
}

const DAY = 86_400_000;
/** The volume of a candle is told from these shares of the usual one on. */
const LIVELY = 1.5;
const QUIET = 0.7;
/** Bitcoin's day is told from this move on. */
const BTC_MOVE = 0.01;
const DOLLARS = 10;

const priceFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 5 });
const ratioFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const percentFormat = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const countFormat = new Intl.NumberFormat('en-US');

export const ideaPrice = (price: number): string => priceFormat.format(price);

/** What it made on 10 dollars risked: `+$1.80`. */
export function onTenDollars(result: number): string {
  const dollars = Math.abs(result * DOLLARS).toFixed(2);
  return `${result < 0 ? '−' : '+'}$${dollars}`;
}

function headlineOf(signal: IdeaSignal, coin: string, side: PositionSide): string {
  const isLong = side === 'long';
  if (signal === 'range-break') return `${coin} broke out of its range`;
  if (signal === 'breakout') return `${coin} went past its 3-day ${isLong ? 'high' : 'low'}`;
  return `${coin} went past its nearest ${isLong ? 'resistance' : 'support'}`;
}

function daysText(ms: number): string {
  const days = Math.max(1, Math.round(ms / DAY));
  return days === 1 ? '1 day' : `${String(days)} days`;
}

function whatOf({ plan, facts }: IdeaToTell): string {
  const closed = `Closed at ${ideaPrice(plan.entry)}.`;
  const { range } = facts;
  if (range === null) return closed;
  const between = `${ideaPrice(range.bottom)} – ${ideaPrice(range.top)}`;
  return `Range ${between}, held for ${daysText(plan.at - range.from)}. ${closed}`;
}

/** One thing around an idea, and whether it speaks for it. */
interface Reason {
  readonly good: boolean;
  readonly text: string;
}

function volumeReason({ volume }: IdeaFacts): Reason[] {
  if (volume === null || (volume > QUIET && volume < LIVELY)) return [];
  const isLively = volume >= LIVELY;
  return [{ good: isLively, text: `volume ${ratioFormat.format(volume)} times the usual` }];
}

function bitcoinReasons({ signal, plan, facts }: IdeaToTell): Reason[] {
  const { btcDay, btcSwings } = facts;
  const reasons: Reason[] = [];
  if (plan.coin !== 'BTC' && btcDay !== null && Math.abs(btcDay) >= BTC_MOVE) {
    const good = btcDay > 0 === (plan.side === 'long');
    const move = `${btcDay > 0 ? 'rose' : 'fell'} ${percentFormat.format(Math.abs(btcDay))} in a day`;
    reasons.push({ good, text: `Bitcoin ${move}` });
  }
  // The other signals come only while it is calm.
  if (signal !== 'range-break') return reasons;
  if (btcSwings === 'agitated') reasons.push({ good: false, text: 'Bitcoin is agitated' });
  return reasons;
}

/** In the research nearly all the gains of the ranges came from the downward breaks. */
function sideReason({ signal, plan }: IdeaToTell): Reason[] {
  if (signal !== 'range-break') return [];
  return plan.side === 'short'
    ? [{ good: true, text: 'downward breaks did better in the past' }]
    : [{ good: false, text: 'upward breaks made almost nothing in the past' }];
}

function crowdReason({ plan, othersOpen }: IdeaToTell): Reason[] {
  if (othersOpen === 0) return [];
  const others =
    othersOpen === 1 ? `1 other ${plan.side} idea is` : `${String(othersOpen)} other ${plan.side} ideas are`;
  return [{ good: false, text: `${others} open: together they are almost one bet` }];
}

function planOf({ entry, stop, target }: IdeaToTell['plan']): string {
  const far = percentFormat.format(Math.abs(stop / entry - 1));
  const end = target === null ? 'no target: the stop follows the price' : `target ${ideaPrice(target)}`;
  return `Stop ${ideaPrice(stop)} (${far} away), ${end}.`;
}

export function ideaPast(signal: IdeaSignal): string {
  const { cases, won, average } = IDEA_RULES[signal].past;
  const made = `${onTenDollars(average)} on average for every $${String(DOLLARS)} risked`;
  return `${countFormat.format(cases)} similar cases, ${percentFormat.format(won)} won, ${made}`;
}

export function ideaWords(idea: IdeaToTell): IdeaWords {
  const { signal, plan } = idea;
  const reasons = [...sideReason(idea), ...volumeReason(idea.facts), ...bitcoinReasons(idea), ...crowdReason(idea)];
  const told = (good: boolean): string[] => reasons.filter((r) => r.good === good).map((r) => r.text);
  return {
    headline: headlineOf(signal, plan.coin, plan.side),
    what: whatOf(idea),
    inFavour: told(true),
    against: told(false),
    plan: planOf(plan),
    past: ideaPast(signal),
  };
}
