import type { AirdropAlertsResponse, AirdropSummary } from '@defigents/api-contract';
import { daysSince } from './airdrops.ts';

/**
 * What the workspace farms (A9): the points noted, how they moved in a week, when it last farmed,
 * whether the points need noting again. Display only: the exact values stay strings.
 */

/** Points noted longer ago than this are worth noting again. */
export const STALE_POINTS_DAYS = 7;

type Farmed = Pick<
  AirdropSummary,
  | 'tracking'
  | 'points'
  | 'pointsDay'
  | 'pointsWeekAgo'
  | 'pointsSource'
  | 'pointsRead'
  | 'lastFarmedDay'
  | 'lastActivityAt'
>;

const startOf = (day: string): string => `${day}T00:00:00Z`;

/**
 * The last moment the workspace did something for a card: a transaction or fill read from its
 * wallets, a task checked, points noted. Null when nothing is known.
 */
export function lastFarmedAt(project: Farmed): string | null {
  const day = project.lastFarmedDay === null ? null : startOf(project.lastFarmedDay);
  const at = project.lastActivityAt;
  if (day === null || at === null) return day ?? at;
  return Date.parse(at) > Date.parse(day) ? at : day;
}

/** What the points added in seven days, as a signed text (`+1,200`); null without both readings or a change. */
export function weekChange(project: Farmed, format: (value: string) => string): string | null {
  if (project.points === null || project.pointsWeekAgo === null) return null;
  const change = Number(project.points) - Number(project.pointsWeekAgo);
  if (change === 0) return null;
  return change > 0 ? `+${format(String(change))}` : `−${format(String(-change))}`;
}

/**
 * The points are read from the program by the wallets' addresses (A10): nothing to note by hand.
 * While no wallet has points there (an anonymous account), they are still typed.
 */
export const pointsAreRead = (project: Farmed): boolean => project.pointsSource !== null && project.pointsRead;

/** Days since the points were noted, when a card farmed has not had them noted for a week. */
export function stalePoints(project: Farmed, now: Date): number | null {
  if (project.tracking !== 'farming' || project.pointsDay === null || pointsAreRead(project)) return null;
  const days = daysSince(startOf(project.pointsDay), now);
  return days > STALE_POINTS_DAYS ? days : null;
}

/** The cards whose points wait to be noted, those forgotten for longer first. */
export function pointsToNote(
  projects: readonly AirdropSummary[],
  now: Date,
): { readonly project: AirdropSummary; readonly days: number }[] {
  return projects
    .flatMap((project) => {
      const days = stalePoints(project, now);
      return days === null ? [] : [{ project, days }];
    })
    .sort((a, b) => b.days - a.days);
}

/** The deadline of a tracked card that comes first. */
export interface NearestDeadline {
  readonly name: string;
  readonly what: string;
  readonly date: string;
}

/** What waits for the user in the airdrops: how many things, the rewards on Merkl counting as one. */
export function waitingAirdrops(
  projects: readonly AirdropSummary[],
  alerts: AirdropAlertsResponse | undefined,
  now: Date,
): { readonly count: number; readonly nearest: NearestDeadline | null } {
  const list = alerts?.alerts ?? [];
  const rewards = alerts !== undefined && alerts.rewards.length > 0 ? 1 : 0;
  const dated = list
    .flatMap(({ name, deadline }) => (deadline === null ? [] : [{ name, what: deadline.what, date: deadline.date }]))
    .toSorted((a, b) => a.date.localeCompare(b.date));
  return { count: list.length + pointsToNote(projects, now).length + rewards, nearest: dated[0] ?? null };
}

/** Points as typed (`1,200.5`) as the API takes them; null when it is not a non-negative number. */
export function parsePoints(text: string): string | null {
  const clean = text.trim().replaceAll(',', '');
  return /^\d+(?:\.\d+)?$/.test(clean) && clean.length <= 30 ? clean : null;
}
