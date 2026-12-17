import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BackupDownloadResponse, CreateInviteResponse, OperatorBackupsResponse } from '@defigents/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const STAMP = '20261217T031500Z';
const DB_FILE = `defigents-${STAMP}-db.dump.age`;
const ROLES_FILE = `defigents-${STAMP}-roles.sql.age`;
const CONTENT = Buffer.from('age-encryption.org/v1\nnot really encrypted, a test file\n');

let dir: string;
let t: TestApp;
let off: TestApp;
let alice: Account;
let bob: TestClient;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'defigents-backups-'));
  await writeFile(join(dir, DB_FILE), CONTENT);
  await writeFile(join(dir, ROLES_FILE), 'roles');
  await writeFile(join(dir, 'notes.txt'), 'not a backup');
  await mkdir(join(dir, `defigents-20261216T031500Z-db.dump.age`));
  t = await startApp({ backupDir: dir });
  off = await startApp();
  alice = await setupAccount(t.app, 'Alice backups');
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob backups')).client;
});

afterAll(async () => {
  await t.close();
  await off.close();
  await rm(dir, { recursive: true, force: true });
});

describe('database backups on the operator page (Agents 4-1)', () => {
  it('lists the runs of the nightly script, for the operator only', async () => {
    const response = await alice.client.get('/api/operator/backups');
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const body = response.body as OperatorBackupsResponse;
    expect(body.backups).toEqual([
      {
        takenAt: '2026-12-17T03:15:00.000Z',
        complete: true,
        files: [
          { name: DB_FILE, part: 'db', bytes: CONTENT.length },
          { name: ROLES_FILE, part: 'roles', bytes: 5 },
        ],
      },
    ]);
    expect(['ok', 'stale']).toContain(body.status);
    expect(errorCode(await bob.get('/api/operator/backups'))).toBe('NOT_FOUND');
  });

  it('hands a file out only after a fresh passkey check', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post('/api/operator/backups/download', { name: DB_FILE }))).toBe('REAUTH_REQUIRED');
    expect((await later.getRaw(`/api/operator/backups/files/${DB_FILE}`)).status).toBe(403);

    const allowed = await alice.client.post('/api/operator/backups/download', { name: DB_FILE });
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
    const { url } = allowed.body as BackupDownloadResponse;
    expect(url).toBe(`/api/operator/backups/files/${DB_FILE}`);
    const file = await alice.client.getRaw(url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/octet-stream');
    expect(file.headers['content-disposition']).toBe(`attachment; filename="${DB_FILE}"`);
    expect(file.bytes.equals(CONTENT)).toBe(true);
  });

  it('serves nothing but the script files of the folder', async () => {
    await symlink(join(dir, DB_FILE), join(dir, `defigents-20261215T031500Z-db.dump.age`)).catch(() => undefined);
    for (const name of ['notes.txt', '..%2Fetc%2Fpasswd', 'defigents-20261216T031500Z-db.dump.age']) {
      const response = await alice.client.post('/api/operator/backups/download', { name: decodeURIComponent(name) });
      expect(['INVALID_INPUT', 'NOT_FOUND'], name).toContain(errorCode(response));
      expect((await alice.client.getRaw(`/api/operator/backups/files/${name}`)).status, name).toBeGreaterThanOrEqual(
        400,
      );
    }
    const linked = await alice.client.post('/api/operator/backups/download', {
      name: 'defigents-20261215T031500Z-db.dump.age',
    });
    expect(errorCode(linked)).toBe('NOT_FOUND');
    expect(errorCode(await bob.post('/api/operator/backups/download', { name: DB_FILE }))).toBe('NOT_FOUND');
  });

  it('shows backups as off where the API has no folder', async () => {
    const operator = await setupAccount(off.app, 'Alice no backups');
    const response = await operator.client.get('/api/operator/backups');
    expect(response.body).toMatchObject({ status: 'off', backups: [] });
  });
});
