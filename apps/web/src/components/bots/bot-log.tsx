import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { eventLook, type EventLook } from '@/lib/bots.ts';
import { formatDateTime } from '@/lib/format.ts';

const DOT: Readonly<Record<EventLook['tone'], string>> = {
  good: 'bg-gain',
  warn: 'bg-warn',
  bad: 'bg-loss',
  neutral: 'bg-mute',
};

export interface LogEntry {
  readonly at: string;
  readonly kind: string;
  readonly message: string;
}

/** What a bot did and why, what it refused to open included; the latest first. */
export function BotLog({
  events,
  look: lookOf = eventLook,
}: Readonly<{ events: readonly LogEntry[]; look?: (kind: string) => EventLook }>): JSX.Element {
  if (events.length === 0) return <p className="text-sm text-mute">Nothing yet.</p>;
  return (
    <ul className="space-y-3 text-sm">
      {events.map((e) => {
        const look = lookOf(e.kind);
        return (
          <li key={`${e.at}-${e.kind}-${e.message}`} className="flex gap-2.5">
            <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT[look.tone])} />
            <div className="min-w-0">
              <p className="font-medium text-ink">
                {look.label} <span className="text-xs font-normal text-mute">· {formatDateTime(e.at)}</span>
              </p>
              <p className="break-words text-sub">{e.message}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
