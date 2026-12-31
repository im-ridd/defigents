import { LOOKUP_JOB, previewChannelResult, type PreviewChannelResult } from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { askWorker } from '../agents/transfer-network.ts';
import { ChannelCheckUnavailableError } from '../errors.ts';

/** A look at a public channel through the worker, which asks Telegram (ADR 0066). */
export interface ChannelChecker {
  /** Throws `ChannelCheckUnavailableError` when nobody answers. */
  preview(channel: string): Promise<PreviewChannelResult>;
}

export class QueueChannelChecker implements ChannelChecker {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async preview(channel: string): Promise<PreviewChannelResult> {
    try {
      return previewChannelResult.parse(
        await askWorker(this.#queue, this.#events, LOOKUP_JOB.previewChannel, { channel }),
      );
    } catch (error) {
      throw new ChannelCheckUnavailableError(undefined, { cause: error });
    }
  }
}

/** Without Valkey (tests, quick local runs) nobody can be asked. */
export const noChannelChecker: ChannelChecker = {
  preview: () => Promise.reject(new ChannelCheckUnavailableError()),
};
