import type { AirdropFarmDayView, AirdropFarmingView, TaskRepeat } from '@defigents/api-contract';
import { isTaskDone, utcDay } from './airdrop-views.ts';

/**
 * What a workspace farmed (A9): the tasks it checked day by day, the days and weeks it farmed and
 * the log the card shows. Pure functions over what the repository read.
 */

const DAY_MS = 86_400_000;

export interface LoggedTask {
  readonly id: string;
  readonly title: string;
  readonly repeat: TaskRepeat;
}

/** A task done on a day, as the log keeps it. */
export interface TaskLogRow {
  readonly taskId: string;
  readonly day: string;
  readonly title: string;
}

export interface TaskLogChanges {
  /** Tasks checked now: logged on today's date. */
  readonly added: readonly { taskId: string; title: string }[];
  /** Tasks unchecked: the day they had been done on comes out of the log. */
  readonly removed: readonly { taskId: string; day: string }[];
}

/**
 * How the log changes when the tasks done go from `previous` to `next` (as `mergeTasksDone` made
 * it): a task done now that was not is added; a task that counted as done and no longer is was
 * unchecked, and its day is removed. A repeating task that simply expired is not touched.
 */
export function taskLogChanges(
  tasks: readonly LoggedTask[],
  previous: Readonly<Record<string, string>>,
  next: Readonly<Record<string, string>>,
  now: Date,
): TaskLogChanges {
  const added: { taskId: string; title: string }[] = [];
  const removed: { taskId: string; day: string }[] = [];
  for (const task of tasks) {
    const before = previous[task.id];
    const after = next[task.id];
    const wasDone = before !== undefined && isTaskDone(task.repeat, new Date(before), now);
    if (after !== undefined && after !== before) added.push({ taskId: task.id, title: task.title });
    if (wasDone && after === undefined) removed.push({ taskId: task.id, day: utcDay(new Date(before)) });
  }
  return { added, removed };
}

/** The Monday (UTC) of a day's ISO week. */
export function weekOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return utcDay(new Date(date.getTime() - sinceMonday * DAY_MS));
}

/** The days and weeks farmed, from every day the workspace checked a task or noted its points. */
export function farmingView(days: readonly string[]): AirdropFarmingView {
  const distinct = [...new Set(days)].toSorted((a, b) => a.localeCompare(b));
  return {
    days: distinct.length,
    weeks: new Set(distinct.map(weekOf)).size,
    firstDay: distinct[0] ?? null,
  };
}

/**
 * The log the card shows: the days farmed, newest first, with their tasks and points. Points read
 * from the program (A10) are no day of farming: they fill in the points of a day farmed, and the
 * chart shows them all.
 */
export function farmLog(
  tasks: readonly TaskLogRow[],
  points: readonly { day: string; points: string; read?: boolean }[],
  limit: number,
): AirdropFarmDayView[] {
  const days = new Map<string, { tasks: string[]; points: string | null }>();
  const entry = (day: string) => {
    let found = days.get(day);
    if (found === undefined) {
      found = { tasks: [], points: null };
      days.set(day, found);
    }
    return found;
  };
  for (const row of tasks) entry(row.day).tasks.push(row.title);
  for (const row of points) {
    if (row.read !== true) entry(row.day).points = row.points;
  }
  for (const row of points) {
    const day = days.get(row.day);
    if (row.read === true && day !== undefined) day.points = row.points;
  }
  return [...days.entries()]
    .toSorted(([a], [b]) => b.localeCompare(a))
    .slice(0, limit)
    .map(([day, { tasks: titles, points: noted }]) => ({
      day,
      tasks: titles.toSorted((a, b) => a.localeCompare(b)),
      points: noted,
    }));
}
