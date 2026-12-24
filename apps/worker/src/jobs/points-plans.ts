import type { FundingEvent, PairBooks, PointsPlan } from '@defigents/strategies';
import { closeAll, type Market } from './funding-market.ts';

/**
 * The hourly step of a points plan (Agents 6-1, ADR 0047): margins, cost so far and, at every round, the
 * pairs that take the place of the ones held, at the prices of the venues' real books.
 */

export async function keepUpPlan(plan: PointsPlan, market: Market): Promise<FundingEvent[]> {
  // Every pair has a leg on both: without one of them there is no price to judge it by, nor to close it at.
  if (!plan.venues.every((venue) => market.answered.has(venue))) return [];
  const events = plan.topUp();
  events.push(...(await closeAll(plan.unsafe(market.quotes, market.answered), plan, market)));
  plan.weigh(await heldBooks(plan, market));
  const ending = plan.judge(market.now);
  if (ending !== null) {
    events.push(...(await closeAll(plan.everything(ending), plan, market)));
    return events;
  }
  events.push(...plan.turn(market.now));
  const { chosen, events: missing } = plan.isLookDue(market.now) ? await look(plan, market) : NOTHING;
  events.push(...(await closeAll(plan.outdated(chosen.length), plan, market)));
  events.push(...plan.openAll(chosen, market.now), ...missing);
  return events;
}

type Look = ReturnType<PointsPlan['choose']>;
const NOTHING: Look = { chosen: [], events: [] };

async function heldBooks(plan: PointsPlan, market: Market): Promise<Map<number, PairBooks>> {
  const books = new Map<number, PairBooks>();
  for (const { id, coin, short, long } of plan.book.positions) {
    const read = await market.books({ coin, short: short.venue, long: long.venue });
    if (read !== undefined) books.set(id, read);
  }
  return books;
}

/** Looks for the pairs the round still misses: by the quotes first, then in the order books of the best ones. */
async function look(plan: PointsPlan, market: Market): Promise<Look> {
  const averages = await market.averages();
  const pairs = plan.search(averages, market.quotes, market.now);
  if (pairs.length === 0) return { chosen: [], events: [plan.wait(averages, market.quotes, market.now)] };
  const books = new Map<string, PairBooks>();
  for (const pair of pairs) {
    const read = await market.books(pair);
    if (read !== undefined) books.set(pair.coin, read);
  }
  // No order book could be read: the next step tries again.
  return books.size === 0 ? NOTHING : plan.choose(pairs, books, market.quotes, market.now);
}
