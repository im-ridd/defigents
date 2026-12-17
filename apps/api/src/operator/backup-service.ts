import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { BACKUP_FILE_NAME, type BackupDownloadResponse, type OperatorBackupsResponse } from '@defigents/api-contract';
import type { Alert } from '@defigents/core';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError } from '../errors.ts';
import type { PeriodicCheck } from '../periodic.ts';
import {
  BACKUP_STALE_AFTER_HOURS,
  backupAgeHours,
  backupRuns,
  backupStatus,
  lastCompleteRun,
  type BackupFile,
} from './backups.ts';

/**
 * The database backups on the operator page (ADR 0013, Agents 4-1). The files are encrypted on the
 * server to the operator's age key, which never comes here: the API only lists and hands them out,
 * to the platform's own account, after a fresh passkey check.
 */

export interface OpenedBackup {
  readonly stream: Readable;
  readonly bytes: number;
}

/** The folder the nightly script writes into, mounted read-only in the API's container. */
export interface BackupFolder {
  list(): Promise<BackupFile[]>;
  /** The file of that name, or undefined when there is none. */
  file(name: string): Promise<BackupFile | undefined>;
  /** Its bytes; only for a name `file` found. */
  read(name: string): Readable;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export class DiskBackupFolder implements BackupFolder {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async list(): Promise<BackupFile[]> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch (error) {
      // No folder yet: the script never ran.
      if (isMissing(error)) return [];
      throw error;
    }
    const files = await Promise.all(names.map((n) => this.file(n)));
    return files.filter((f) => f !== undefined);
  }

  /** A regular file with a backup's name only: a link or a folder is not served. */
  async file(name: string): Promise<BackupFile | undefined> {
    if (!BACKUP_FILE_NAME.test(name)) return undefined;
    try {
      const stats = await lstat(join(this.#dir, name));
      return stats.isFile() ? { name, bytes: stats.size } : undefined;
    } catch (error) {
      // Removed by the script's clean-up between the listing and now.
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  read(name: string): Readable {
    if (!BACKUP_FILE_NAME.test(name)) throw new NotFoundError('Backup not found');
    return createReadStream(join(this.#dir, name));
  }
}

export interface BackupServiceDeps {
  /** Undefined where the API has no backup folder (development). */
  readonly folder: BackupFolder | undefined;
  readonly isOperator: (userId: string) => Promise<boolean>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

/** The path the browser downloads a file from. */
export function backupFileUrl(name: string): string {
  return `/api/operator/backups/files/${name}`;
}

export class BackupService {
  readonly #deps: BackupServiceDeps;
  readonly #now: () => Date;

  constructor(deps: BackupServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async overview(session: SessionContext): Promise<OperatorBackupsResponse> {
    await this.#operator(session);
    const { folder } = this.#deps;
    if (folder === undefined) return { status: 'off', staleAfterHours: BACKUP_STALE_AFTER_HOURS, backups: [] };
    const backups = backupRuns(await folder.list());
    return { status: backupStatus(backups, this.#now()), staleAfterHours: BACKUP_STALE_AFTER_HOURS, backups };
  }

  /** Checks the passkey and the file before the browser starts the download. */
  async authorize(session: SessionContext, name: string): Promise<BackupDownloadResponse> {
    await this.#find(session, name);
    return { url: backupFileUrl(name) };
  }

  /** The file, for the platform's own account after a fresh passkey check. */
  async open(session: SessionContext, name: string): Promise<OpenedBackup> {
    const { folder, file } = await this.#find(session, name);
    return { stream: folder.read(name), bytes: file.bytes };
  }

  async #find(session: SessionContext, name: string): Promise<{ folder: BackupFolder; file: BackupFile }> {
    await this.#operator(session);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const { folder } = this.#deps;
    const file = await folder?.file(name);
    if (folder === undefined || file === undefined) throw new NotFoundError('Backup not found');
    return { folder, file };
  }

  async #operator(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }
}

/** How often the API looks at the backups. */
export const BACKUP_WATCH_MS = 3_600_000;
/** A late backup is told again after this long, while it lasts. */
export const BACKUP_ALERT_COOLDOWN_SECONDS = 24 * 3600;

export interface BackupWatchDeps {
  readonly folder: BackupFolder;
  readonly raise: (alert: Alert, once: { dedupKey: string; cooldownSeconds: number }) => Promise<unknown>;
  readonly warn: (error: unknown) => void;
  readonly now?: () => Date;
}

/** Tells the operator on Telegram when the nightly backup is late or was never made (ADR 0043). */
export class BackupWatch implements PeriodicCheck {
  readonly #deps: BackupWatchDeps;

  constructor(deps: BackupWatchDeps) {
    this.#deps = deps;
  }

  async check(): Promise<void> {
    try {
      const now = this.#deps.now?.() ?? new Date();
      const runs = backupRuns(await this.#deps.folder.list());
      if (backupStatus(runs, now) === 'ok') return;
      await this.#deps.raise(
        {
          kind: 'operator.backup.stale',
          data: { lastAt: lastCompleteRun(runs)?.takenAt ?? null, hours: backupAgeHours(runs, now) ?? null },
        },
        { dedupKey: 'backup:stale', cooldownSeconds: BACKUP_ALERT_COOLDOWN_SECONDS },
      );
    } catch (error) {
      this.#deps.warn(error);
    }
  }
}
