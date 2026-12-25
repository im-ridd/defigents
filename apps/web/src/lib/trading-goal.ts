import type { PointsPlanSummary, TradingGoal } from '@defigents/api-contract';
import { formatDeadlineDay } from './airdrops.ts';
import { formatPrice, formatUsd } from './format.ts';
import { venueName } from './market.ts';
import { count } from './trials.ts';

/** The volume a trading task of a card takes (Agents 6-2), and the points plan that makes it. */

const inWords = new Intl.ListFormat('en-US');

/** "$2,000 of volume every 7 days, until Jan 31, 2027". */
export function goalText({ volumeUsd, everyDays, until }: TradingGoal): string {
  const often = everyDays === 1 ? 'every day' : `every ${count(everyDays, 'day')}`;
  const end = until === null ? 'with no end announced' : `until ${formatDeadlineDay(until)}`;
  return `${formatPrice(volumeUsd)} of volume ${often}, ${end}`;
}

export const askedByText = ({ askedBy }: TradingGoal): string =>
  askedBy === 'campaign' ? 'Asked by the campaign.' : 'Our own target: the campaign gives no figure.';

/** The plan that is making volume for a campaign now; two of them can never share one (ADR 0047). */
export const planFor = (campaign: string, plans: readonly PointsPlanSummary[]): PointsPlanSummary | undefined =>
  plans.find((plan) => plan.status !== 'stopped' && plan.campaigns.some(({ venue }) => venue === campaign));

/** "$1,000.00 of $12,000 traded on Arch, for $0.80", the cost being of the whole plan. */
export function planProgress({ campaigns, total, spent }: PointsPlanSummary, campaign: string): string {
  const done = campaigns.find(({ venue }) => venue === campaign)?.done ?? '0';
  const made = `${formatUsd(done)} of ${formatPrice(total)} traded on ${venueName(campaign)}`;
  const cost = Number(spent);
  const paid = cost < 0 ? `${formatUsd(String(-cost))} ahead` : `${formatUsd(spent)} spent`;
  const others = campaigns.filter(({ venue }) => venue !== campaign).map(({ venue }) => venueName(venue));
  return others.length === 0 ? `${made}, ${paid}` : `${made}, ${paid} in all with ${inWords.format(others)}`;
}
