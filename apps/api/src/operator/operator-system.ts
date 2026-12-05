import type { OperatorSystemResponse } from '@defigents/api-contract';
import type { WorkerStatus } from '@defigents/jobs';
import type { QueueCounts, Schedule } from './background.ts';

/** A row of `job_status`: how a kind of job went the last time. */
export interface JobStatusRow {
  readonly job: string;
  readonly queue: string;
  readonly lastStartedAt: Date;
  readonly lastFinishedAt: Date;
  readonly lastOk: boolean;
  readonly lastResult: number | null;
  readonly lastError: string | null;
  readonly lastSuccessAt: Date | null;
  readonly lastFailureAt: Date | null;
  readonly runs: number;
  readonly failures: number;
}

export interface SystemInput {
  readonly apiVersion: string;
  readonly jobs: readonly JobStatusRow[];
  readonly schedules: readonly Schedule[];
  readonly queues: readonly QueueCounts[];
  readonly worker: WorkerStatus | undefined;
  readonly databaseBytes: number;
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

type JobView = OperatorSystemResponse['jobs'][number];

/** A recurring job that never ran yet: only its schedule. */
function scheduledOnly(schedule: Schedule): JobView {
  return {
    job: schedule.job,
    queue: schedule.queue,
    lastStartedAt: null,
    lastFinishedAt: null,
    durationMs: null,
    lastOk: null,
    lastResult: null,
    lastError: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    runs: 0,
    failures: 0,
    everyMs: schedule.everyMs,
    nextAt: iso(schedule.nextAt),
  };
}

/**
 * The admin page's view of the background work (ADR 0031): each kind of job with its last run and,
 * when it is recurring, its schedule; the queues; the external services as the worker reports
 * them. Pure. Jobs are listed recurring first, then by name.
 */
export function operatorSystem(input: SystemInput): OperatorSystemResponse {
  const scheduleOf = new Map(input.schedules.map((s) => [`${s.queue}|${s.job}`, s]));
  const jobs: JobView[] = input.jobs.map((row) => {
    const schedule = scheduleOf.get(`${row.queue}|${row.job}`);
    scheduleOf.delete(`${row.queue}|${row.job}`);
    return {
      job: row.job,
      queue: row.queue,
      lastStartedAt: iso(row.lastStartedAt),
      lastFinishedAt: iso(row.lastFinishedAt),
      durationMs: Math.max(0, row.lastFinishedAt.getTime() - row.lastStartedAt.getTime()),
      lastOk: row.lastOk,
      lastResult: row.lastResult,
      lastError: row.lastError,
      lastSuccessAt: iso(row.lastSuccessAt),
      lastFailureAt: iso(row.lastFailureAt),
      runs: row.runs,
      failures: row.failures,
      everyMs: schedule?.everyMs ?? null,
      nextAt: iso(schedule?.nextAt ?? null),
    };
  });
  jobs.push(...[...scheduleOf.values()].map(scheduledOnly));
  return {
    api: { version: input.apiVersion },
    worker: input.worker
      ? { version: input.worker.version, startedAt: input.worker.startedAt, reportedAt: input.worker.at }
      : null,
    jobs: jobs.toSorted(
      (a, b) => Number(b.everyMs !== null) - Number(a.everyMs !== null) || a.job.localeCompare(b.job),
    ),
    queues: [...input.queues],
    providers: input.worker?.providers ?? [],
    database: { sizeBytes: input.databaseBytes },
  };
}
