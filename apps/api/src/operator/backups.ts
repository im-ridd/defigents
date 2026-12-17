import { BACKUP_FILE_NAME, type BackupStatus, type OperatorBackup } from '@defigents/api-contract';

/**
 * The database backups the nightly script leaves on the server (ADR 0013, Agents 4-1), read from
 * their names: each run writes two files with the same UTC stamp, the roles and the database.
 * Pure: the folder is read elsewhere.
 */

/** The script runs every night: past a day and two hours a run was missed. */
export const BACKUP_STALE_AFTER_HOURS = 26;

export interface BackupFile {
  readonly name: string;
  readonly bytes: number;
}

type Part = OperatorBackup['files'][number]['part'];

const PARTS: Readonly<Record<string, Part>> = { 'db.dump': 'db', 'roles.sql': 'roles' };

/** The stamp of a name (`20261217T031500Z`) as a date. */
function stampDate(stamp: string): Date {
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
  return new Date(iso);
}

/** The run and part a file belongs to; undefined for any other name. */
export function backupPart(name: string): { readonly takenAt: Date; readonly part: Part } | undefined {
  const match = BACKUP_FILE_NAME.exec(name);
  const stamp = match?.[1];
  const part = match?.[2] === undefined ? undefined : PARTS[match[2]];
  if (stamp === undefined || part === undefined) return undefined;
  const takenAt = stampDate(stamp);
  return Number.isNaN(takenAt.getTime()) ? undefined : { takenAt, part };
}

/** The runs, newest first; files of other shapes are left out. */
export function backupRuns(files: readonly BackupFile[]): OperatorBackup[] {
  const runs = new Map<number, { takenAt: Date; files: OperatorBackup['files'] }>();
  for (const file of files) {
    const parsed = backupPart(file.name);
    if (parsed === undefined) continue;
    const key = parsed.takenAt.getTime();
    const run = runs.get(key) ?? { takenAt: parsed.takenAt, files: [] };
    run.files.push({ name: file.name, part: parsed.part, bytes: file.bytes });
    runs.set(key, run);
  }
  return [...runs.values()]
    .toSorted((a, b) => b.takenAt.getTime() - a.takenAt.getTime())
    .map((run) => ({
      takenAt: run.takenAt.toISOString(),
      complete: run.files.some((f) => f.part === 'db') && run.files.some((f) => f.part === 'roles'),
      // The database first: it is the file one usually wants.
      files: run.files.toSorted((a, b) => a.part.localeCompare(b.part)),
    }));
}

/** The newest run with both parts. */
export function lastCompleteRun(runs: readonly OperatorBackup[]): OperatorBackup | undefined {
  return runs.find((run) => run.complete);
}

/** Whole hours from the newest complete run to `now`; undefined with none. */
export function backupAgeHours(runs: readonly OperatorBackup[], now: Date): number | undefined {
  const last = lastCompleteRun(runs);
  if (last === undefined) return undefined;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(last.takenAt)) / 3_600_000));
}

export function backupStatus(runs: readonly OperatorBackup[], now: Date): Exclude<BackupStatus, 'off'> {
  const hours = backupAgeHours(runs, now);
  if (hours === undefined) return 'missing';
  return hours >= BACKUP_STALE_AFTER_HOURS ? 'stale' : 'ok';
}
