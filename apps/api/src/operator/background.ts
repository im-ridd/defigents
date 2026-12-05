import { workerStatusSchema, type WorkerStatus } from '@defigents/jobs';

export interface QueueCounts {
  readonly name: string;
  readonly waiting: number;
  readonly active: number;
  readonly delayed: number;
  readonly failed: number;
}

export interface Schedule {
  readonly queue: string;
  readonly job: string;
  readonly everyMs: number | null;
  readonly nextAt: Date | null;
}

/** What the admin page reads of the background work (ADR 0031): queues, schedules, the worker's report. */
export interface BackgroundReads {
  queues(): Promise<QueueCounts[]>;
  schedules(): Promise<Schedule[]>;
  /** Undefined when the worker has not reported lately. */
  workerStatus(): Promise<WorkerStatus | undefined>;
}

/** The subset of a BullMQ queue the admin page uses. */
export interface ReadableQueue {
  readonly name: string;
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
  getJobSchedulers(): Promise<{ name: string; every?: number | null; next?: number | null }[]>;
}

/** Background reads over BullMQ queues and the worker's status key in Valkey. */
export class QueueBackground implements BackgroundReads {
  readonly #queues: readonly ReadableQueue[];
  readonly #readStatus: () => Promise<string | null>;

  constructor(queues: readonly ReadableQueue[], readStatus: () => Promise<string | null>) {
    this.#queues = queues;
    this.#readStatus = readStatus;
  }

  queues(): Promise<QueueCounts[]> {
    return Promise.all(
      this.#queues.map(async (queue) => {
        const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
        return {
          name: queue.name,
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          delayed: counts.delayed ?? 0,
          failed: counts.failed ?? 0,
        };
      }),
    );
  }

  async schedules(): Promise<Schedule[]> {
    const out: Schedule[] = [];
    for (const queue of this.#queues) {
      for (const s of await queue.getJobSchedulers()) {
        out.push({
          queue: queue.name,
          job: s.name,
          everyMs: s.every ?? null,
          nextAt: s.next === undefined || s.next === null ? null : new Date(s.next),
        });
      }
    }
    return out;
  }

  async workerStatus(): Promise<WorkerStatus | undefined> {
    const raw = await this.#readStatus();
    if (raw === null) return undefined;
    try {
      return workerStatusSchema.parse(JSON.parse(raw));
    } catch {
      return undefined;
    }
  }
}
