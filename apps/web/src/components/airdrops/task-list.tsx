'use client';

import type { AirdropCardResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, cn, Empty, Section } from '@/components/ui.tsx';
import { REPEAT_LABELS, TASK_KIND_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { trackingBody } from './tracking.tsx';
import { Goal } from './trading-goal.tsx';

/**
 * What there is to do. Checking a task saves it at once (and starts tracking the card); a daily task
 * is unchecked again the next day (UTC), a weekly one after seven days.
 */
export function TaskList({
  tenantId,
  card,
  canEdit,
  operator,
  onSaved,
}: Readonly<{
  tenantId: string;
  card: AirdropCardResponse;
  canEdit: boolean;
  /** The platform's own account: the only one with points plans. */
  operator: boolean;
  onSaved: () => Promise<void>;
}>): JSX.Element {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toggle = (taskId: string, done: boolean): void => {
    const current = card.taskList.filter((t) => t.done && t.id !== taskId).map((t) => t.id);
    setBusy(taskId);
    setError(null);
    api
      .trackAirdrop(tenantId, card.id, trackingBody(card, { tasksDone: done ? [...current, taskId] : current }))
      .then(() => onSaved())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(null);
      });
  };
  return (
    <Section
      title="Tasks"
      actions={
        card.tasks > 0 ? (
          <span className="text-sm text-sub tabular-nums">
            {card.tasksDone} of {card.tasks} done
          </span>
        ) : null
      }
    >
      {card.taskList.length === 0 ? <Empty>No tasks listed.</Empty> : null}
      <ul className="divide-y divide-line">
        {card.taskList.map((task) => (
          <li key={task.id} className="flex items-start gap-3 py-3">
            <input
              type="checkbox"
              aria-label={task.title}
              checked={task.done}
              disabled={!canEdit || busy !== null}
              onChange={(event) => {
                toggle(task.id, event.target.checked);
              }}
              className="mt-px size-[1.125rem] shrink-0 accent-accent"
            />
            <div className="min-w-0 flex-1 text-sm">
              <span className={cn('break-words', task.done ? 'text-mute line-through' : 'text-ink')}>
                {task.url ? (
                  <a href={task.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    {task.title}
                  </a>
                ) : (
                  task.title
                )}
              </span>
              {task.trading === null ? null : <Goal goal={task.trading} operator={operator} />}
            </div>
            <span className="flex shrink-0 flex-wrap justify-end gap-1">
              {task.kind === 'other' ? null : <Badge>{TASK_KIND_LABELS[task.kind]}</Badge>}
              {task.repeat === 'once' ? null : <Badge>{REPEAT_LABELS[task.repeat]}</Badge>}
            </span>
          </li>
        ))}
      </ul>
      {error ? (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </Section>
  );
}
