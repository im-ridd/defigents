import type { ChatChannel } from '@defigents/core';
import { replyTo, type ChatAccounts } from './commands.ts';
import { deliverAlerts, type AlertQueue } from './deliver.ts';

/**
 * The bot's two loops (ADR 0043), both always on in the worker: long polling for the commands, and
 * a delivery of the queued alerts every few seconds. Errors are logged and retried; they never stop
 * the worker.
 */

/** Telegram holds a poll open this long when nothing arrives (its limit is 50 s). */
export const POLL_WAIT_SECONDS = 25;
const DELIVERY_INTERVAL_MS = 5000;
const FIRST_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 60_000;

/** Where the reading of the bot's queue stopped, kept across restarts (Valkey). */
export interface PollPosition {
  get(): Promise<number | undefined>;
  set(updateId: number): Promise<void>;
}

export interface TelegramLoopDeps {
  readonly channel: ChatChannel;
  readonly accounts: ChatAccounts;
  readonly queue: AlertQueue;
  readonly position: PollPosition;
  readonly appUrl: string | undefined;
  readonly sleep: (ms: number) => Promise<void>;
  readonly warn: (message: string, error: unknown) => void;
}

/** Reads one batch of messages and answers each; returns once the position is saved. */
export async function pollOnce(deps: TelegramLoopDeps, waitSeconds: number): Promise<number> {
  const after = await deps.position.get();
  const poll = await deps.channel.poll(after, waitSeconds);
  for (const message of poll.messages) {
    try {
      const reply = await replyTo(message, deps.accounts);
      if (reply !== undefined) await deps.channel.send(message.chatId, reply);
    } catch (error) {
      // One bad message never blocks the queue: it is skipped with the batch.
      deps.warn('telegram command not answered', error);
    }
  }
  if (poll.last !== undefined) await deps.position.set(poll.last);
  return poll.messages.length;
}

/** Starts both loops; the returned function stops them (a poll in flight ends on its own). */
export function startTelegramLoops(deps: TelegramLoopDeps): () => void {
  let running = true;
  const polling = async (): Promise<void> => {
    let backoff = FIRST_BACKOFF_MS;
    while (running) {
      try {
        await pollOnce(deps, POLL_WAIT_SECONDS);
        backoff = FIRST_BACKOFF_MS;
      } catch (error) {
        deps.warn('telegram poll failed', error);
        await deps.sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      }
    }
  };
  void polling();

  let delivering = false;
  const timer = setInterval(() => {
    if (delivering) return;
    delivering = true;
    deliverAlerts(deps)
      .catch((error: unknown) => {
        deps.warn('alerts not delivered', error);
      })
      .finally(() => {
        delivering = false;
      });
  }, DELIVERY_INTERVAL_MS);

  return () => {
    running = false;
    clearInterval(timer);
  };
}
