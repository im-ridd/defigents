import type { Alert } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { BackupWatch, type BackupFolder } from './backup-service.ts';
import { backupAgeHours, backupPart, backupRuns, backupStatus } from './backups.ts';

const db = (stamp: string, bytes = 100): { name: string; bytes: number } => ({
  name: `defigents-${stamp}-db.dump.age`,
  bytes,
});
const roles = (stamp: string): { name: string; bytes: number } => ({
  name: `defigents-${stamp}-roles.sql.age`,
  bytes: 5,
});

describe('backup names', () => {
  it('reads the run and the part of the script names only', () => {
    expect(backupPart('defigents-20261217T031500Z-db.dump.age')).toEqual({
      takenAt: new Date('2026-12-17T03:15:00Z'),
      part: 'db',
    });
    expect(backupPart('defigents-20261217T031500Z-roles.sql.age')?.part).toBe('roles');
    for (const name of [
      'defigents-20261217T031500Z-db.dump.age.partial',
      '../defigents-20261217T031500Z-db.dump.age',
      'defigents-20261217T031500Z-db.dump',
      'defigents-20261399T031500Z-db.dump.age',
      'notes.txt',
    ]) {
      expect(backupPart(name), name).toBeUndefined();
    }
  });

  it('groups the files by run, newest first, and tells an incomplete run', () => {
    const runs = backupRuns([
      db('20261216T031500Z'),
      roles('20261216T031500Z'),
      roles('20261217T031500Z'),
      db('20261217T031500Z', 200),
      db('20261218T031500Z'),
      { name: 'stray.txt', bytes: 1 },
    ]);
    expect(runs.map((r) => [r.takenAt, r.complete])).toEqual([
      ['2026-12-18T03:15:00.000Z', false],
      ['2026-12-17T03:15:00.000Z', true],
      ['2026-12-16T03:15:00.000Z', true],
    ]);
    expect(runs[1]?.files.map((f) => [f.part, f.bytes])).toEqual([
      ['db', 200],
      ['roles', 5],
    ]);
  });
});

describe('backup status', () => {
  const runs = backupRuns([db('20261217T031500Z'), roles('20261217T031500Z'), db('20261218T031500Z')]);

  it('counts from the newest complete run', () => {
    expect(backupAgeHours(runs, new Date('2026-12-18T04:00:00Z'))).toBe(24);
    expect(backupStatus(runs, new Date('2026-12-18T04:00:00Z'))).toBe('ok');
    expect(backupStatus(runs, new Date('2026-12-18T05:15:00Z'))).toBe('stale');
  });

  it('is missing with no complete run', () => {
    expect(backupStatus([], new Date())).toBe('missing');
    expect(backupStatus(backupRuns([db('20261218T031500Z')]), new Date())).toBe('missing');
  });
});

function folderOf(files: { name: string; bytes: number }[]): BackupFolder {
  return {
    list: () => Promise.resolve(files),
    file: (name) => Promise.resolve(files.find((f) => f.name === name)),
    read: () => {
      throw new Error('not read here');
    },
  };
}

describe('the backup watch', () => {
  const raised: { alert: Alert; dedupKey: string }[] = [];
  const watch = (files: { name: string; bytes: number }[], fail = false): BackupWatch =>
    new BackupWatch({
      folder: fail ? { ...folderOf(files), list: () => Promise.reject(new Error('EACCES')) } : folderOf(files),
      raise: (alert, once) => {
        raised.push({ alert, dedupKey: once.dedupKey });
        return Promise.resolve();
      },
      warn: () => undefined,
      now: () => new Date('2026-12-19T06:00:00Z'),
    });

  it('stays quiet while the backups are fresh', async () => {
    raised.length = 0;
    await watch([db('20261219T031500Z'), roles('20261219T031500Z')]).check();
    expect(raised).toEqual([]);
  });

  it('tells a late backup and a server without any', async () => {
    raised.length = 0;
    await watch([db('20261217T031500Z'), roles('20261217T031500Z')]).check();
    await watch([]).check();
    expect(raised).toEqual([
      {
        alert: { kind: 'operator.backup.stale', data: { lastAt: '2026-12-17T03:15:00.000Z', hours: 50 } },
        dedupKey: 'backup:stale',
      },
      { alert: { kind: 'operator.backup.stale', data: { lastAt: null, hours: null } }, dedupKey: 'backup:stale' },
    ]);
  });

  it('never throws when the folder cannot be read', async () => {
    raised.length = 0;
    await expect(watch([], true).check()).resolves.toBeUndefined();
    expect(raised).toEqual([]);
  });
});
