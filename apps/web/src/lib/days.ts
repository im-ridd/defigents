import { formatDate, formatDay, formatTime } from './format.ts';

const isSameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

/** "Today" or "Yesterday"; undefined for any other day. */
export function nearDay(iso: string, now: Date): 'Today' | 'Yesterday' | undefined {
  const date = new Date(iso);
  if (isSameDay(date, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return isSameDay(date, yesterday) ? 'Yesterday' : undefined;
}

/** A day of a history: "Today", "Yesterday", "Dec 27", with the year once it is another one. */
export function dayName(iso: string, now: Date): string {
  const near = nearDay(iso, now);
  if (near !== undefined) return near;
  return new Date(iso).getFullYear() === now.getFullYear() ? formatDay(iso) : formatDate(iso);
}

/** The day and the time of something: "Today, 05:04 PM", "Dec 27, 10:23 PM". */
export const momentName = (iso: string, now: Date): string => `${dayName(iso, now)}, ${formatTime(iso)}`;

export interface Day<T> {
  readonly name: string;
  readonly items: T[];
}

/** Items under the name of their day, in the order given. */
export function groupByDay<T extends { readonly ts: string }>(items: readonly T[], now: Date): Day<T>[] {
  const days: Day<T>[] = [];
  for (const item of items) {
    const name = dayName(item.ts, now);
    const last = days.at(-1);
    if (last?.name === name) last.items.push(item);
    else days.push({ name, items: [item] });
  }
  return days;
}
