import type { Alert } from '@defigents/core';
import { raiseOperatorAlert, type Database } from '@defigents/db';
import type { Job, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { FailureStreaks, type OperatorAlert } from './alerts/operator-watch.ts';
import { errorText, log } from './log.ts';

/** One run of a job, as the admin page shows it (ADR 0031). */
export interface JobRun {
  readonly job: string;
  readonly queue: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly ok: boolean;
  /** What the job did, when it answers with a number (assets priced, candles written...). */
  readonly result: number | null;
  readonly error: string | null;
}

/** The run of a finished BullMQ job; undefined when it never started (removed while waiting). */
export function jobRun(
  job: Pick<Job, 'name' | 'processedOn' | 'finishedOn'>,
  queue: string,
  outcome: { result?: unknown; error?: unknown },
): JobRun | undefined {
  if (job.processedOn === undefined) return undefined;
  const finished = job.finishedOn ?? Date.now();
  const ok = outcome.error === undefined;
  return {
    job: job.name,
    queue,
    startedAt: new Date(job.processedOn),
    finishedAt: new Date(finished),
    ok,
    result:
      ok && typeof outcome.result === 'number' && Number.isFinite(outcome.result) ? Math.trunc(outcome.result) : null,
    error: ok ? null : errorText(outcome.error),
  };
}

export async function recordJobRun(db: Database, run: JobRun): Promise<void> {
  await db.execute(sql`SELECT app.record_job_run(${run.job}, ${run.queue}, ${run.startedAt.toISOString()}::timestamptz,
    ${run.finishedAt.toISOString()}::timestamptz, ${run.ok}, ${run.result}, ${run.error})`);
}

/** Failures in a row of every job of this process, whatever its queue (ADR 0043). */
const streaks = new FailureStreaks();

/**
 * Records a finished run, and tells the operator about a job that keeps failing. Best effort: a failed
 * write is logged and never fails or slows the job (it runs after the job is done).
 */
export function noteJobRun(db: Database, run: JobRun): void {
  recordJobRun(db, run).catch((error: unknown) => {
    log.warn('job run not recorded', { job: run.job, error: errorText(error) });
  });
  const failing = streaks.record(run);
  if (failing !== undefined) tellOperator(db, failing);
}

/** Best effort, like the note of a run: whoever has something to tell never waits for it. */
export function tellOperator(db: Database, { alert, once }: OperatorAlert<Alert>): void {
  raiseOperatorAlert(db, alert, once).catch((error: unknown) => {
    log.warn('operator alert not raised', { alert: alert.kind, key: once.dedupKey, error: errorText(error) });
  });
}

/** Records every finished job of a worker. */
export function watchJobRuns(worker: Worker, queue: string, db: Database): void {
  const save = (run: JobRun | undefined): void => {
    if (run !== undefined) noteJobRun(db, run);
  };
  worker.on('completed', (job, result) => {
    save(jobRun(job, queue, { result }));
  });
  worker.on('failed', (job, error) => {
    if (job) save(jobRun(job, queue, { error }));
  });
}
