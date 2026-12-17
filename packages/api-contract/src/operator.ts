import { z } from 'zod';
import { isoDate, uuid } from './common.ts';

/**
 * The operator page (ADR 0031): how the scans of every workspace are going, for the platform's own
 * account only. Never addresses: names, networks, times and errors.
 */
/**
 * `not-started`: found less than an hour ago, its first history step still to come; `none`: no
 * step after that (a network the app reads no history of, such as Gnosis).
 */
export const scanChainState = z.enum(['complete', 'reading', 'failing', 'not-started', 'none']);
export type ScanChainState = z.infer<typeof scanChainState>;

export const operatorScansResponse = z.object({
  wallets: z.array(
    z.object({
      id: uuid,
      /** Workspaces are told apart by id: two can share a name. */
      workspaceId: uuid,
      workspace: z.string(),
      /** The workspace's first owner, by display name. */
      owner: z.string().nullable(),
      label: z.string(),
      /** A wallet the app reads for a managed wallet of Agents. */
      managed: z.boolean(),
      family: z.string(),
      createdAt: isoDate,
      /** Last search for the networks the wallet is active on; null before the first. */
      chainsCheckedAt: isoDate.nullable(),
      /** Last balance reading; null while the first one is pending. */
      lastSnapshotAt: isoDate.nullable(),
      chains: z.array(
        z.object({
          chainId: z.string(),
          name: z.string(),
          state: scanChainState,
          /** The last error of the history step, when it failed. */
          error: z.string().nullable(),
          /** Last history step, and up to when the history was last read whole. */
          updatedAt: isoDate.nullable(),
          syncedAt: isoDate.nullable(),
          transactions: z.number().int().nonnegative(),
        }),
      ),
    }),
  ),
});
export type OperatorScansResponse = z.infer<typeof operatorScansResponse>;
export type OperatorWallet = OperatorScansResponse['wallets'][number];

const quotaUsage = z.object({
  period: z.enum(['day', 'month']),
  used: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
});

/** The background work and the services behind it (ADR 0031, blocks A2 and A3). */
export const operatorSystemResponse = z.object({
  api: z.object({ version: z.string() }),
  /** Null when the worker has not reported for a few minutes: it is not running. */
  worker: z.object({ version: z.string(), startedAt: isoDate, reportedAt: isoDate }).nullable(),
  /** Every kind of job: its last run, its counts and, for the recurring ones, when it runs again. */
  jobs: z.array(
    z.object({
      job: z.string(),
      queue: z.string(),
      lastStartedAt: isoDate.nullable(),
      lastFinishedAt: isoDate.nullable(),
      durationMs: z.number().int().nonnegative().nullable(),
      lastOk: z.boolean().nullable(),
      lastResult: z.number().int().nullable(),
      lastError: z.string().nullable(),
      lastSuccessAt: isoDate.nullable(),
      lastFailureAt: isoDate.nullable(),
      runs: z.number().int().nonnegative(),
      failures: z.number().int().nonnegative(),
      /** Recurring jobs only. */
      everyMs: z.number().int().positive().nullable(),
      nextAt: isoDate.nullable(),
    }),
  ),
  queues: z.array(
    z.object({
      name: z.string(),
      waiting: z.number().int().nonnegative(),
      active: z.number().int().nonnegative(),
      delayed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
  ),
  /** As the worker last reported them: calls since it started, failures, budgets used. */
  providers: z.array(
    z.object({
      service: z.string(),
      breaker: z.enum(['closed', 'open', 'half-open']),
      calls: z.number().int().nonnegative(),
      failures: z.number().int().nonnegative(),
      lastFailure: z.object({ at: isoDate, kind: z.string(), message: z.string() }).nullable(),
      quota: z.array(quotaUsage),
    }),
  ),
  database: z.object({ sizeBytes: z.number().int().nonnegative() }),
});
export type OperatorSystemResponse = z.infer<typeof operatorSystemResponse>;

/**
 * A backup file's name as the nightly script writes it (ADR 0013): a UTC stamp and the part. Only
 * names of this shape are listed or served, so a name can never reach outside the backup folder.
 */
export const BACKUP_FILE_NAME = /^defigents-(\d{8}T\d{6}Z)-(db\.dump|roles\.sql)\.age$/;

/**
 * The database backups on the server (Agents 4-1): `off` where the API has no backup folder
 * (development), `missing` when it holds none, `stale` when the newest complete one is too old.
 */
export const backupStatus = z.enum(['off', 'ok', 'stale', 'missing']);
export type BackupStatus = z.infer<typeof backupStatus>;

export const operatorBackupsResponse = z.object({
  status: backupStatus,
  /** A backup older than this is late (the script runs every night). */
  staleAfterHours: z.number().int().positive(),
  /** One entry per run, newest first; `complete` when both parts are there. */
  backups: z.array(
    z.object({
      takenAt: isoDate,
      complete: z.boolean(),
      files: z.array(
        z.object({
          name: z.string().regex(BACKUP_FILE_NAME),
          /** `db`: the database; `roles`: its roles, restored first. */
          part: z.enum(['db', 'roles']),
          bytes: z.number().int().nonnegative(),
        }),
      ),
    }),
  ),
});
export type OperatorBackupsResponse = z.infer<typeof operatorBackupsResponse>;
export type OperatorBackup = OperatorBackupsResponse['backups'][number];

export const backupDownloadBody = z.object({ name: z.string().max(80).regex(BACKUP_FILE_NAME) });
export type BackupDownloadBody = z.infer<typeof backupDownloadBody>;
export const backupFileParams = backupDownloadBody;

/** Where the browser downloads the file, right after the passkey check. */
export const backupDownloadResponse = z.object({ url: z.string() });
export type BackupDownloadResponse = z.infer<typeof backupDownloadResponse>;
