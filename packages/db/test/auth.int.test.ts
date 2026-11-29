import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  consumeBootstrapToken,
  createBootstrapToken,
  isBootstrapTokenValid,
  redeemRecoveryCode,
  resolveSession,
  type ResolvedSession,
} from '../src/auth-lookups.ts';
import type { DatabaseHandle } from '../src/client.ts';
import { withUser } from '../src/context.ts';
import { authEvents, passkeys, recoveryCodes, sessions } from '../src/schema/index.ts';
import { appDatabase, createWorkspace, expectDbRefusal, ownerClient, type Workspace } from './helpers.ts';

let app: DatabaseHandle;
let owner: pg.Client;
let alice: Workspace;
let bob: Workspace;

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const secret = (): string => randomBytes(16).toString('hex');

const resolve = (tokenHash: string, idleSeconds = 1800): Promise<ResolvedSession | undefined> =>
  resolveSession(app.db, tokenHash, idleSeconds);

async function insertSession(userId: string, overrides: Partial<typeof sessions.$inferInsert> = {}): Promise<string> {
  const token = secret();
  await withUser(app.db, userId, (tx) =>
    tx.insert(sessions).values({
      userId,
      tokenHash: hash(token),
      method: 'passkey',
      expiresAt: new Date(Date.now() + 3_600_000),
      idleExpiresAt: new Date(Date.now() + 1_800_000),
      ...overrides,
    }),
  );
  return hash(token);
}

beforeAll(async () => {
  app = appDatabase();
  owner = await ownerClient();
  alice = await createWorkspace(app.db, 'alice');
  bob = await createWorkspace(app.db, 'bob');
});

afterAll(async () => {
  await owner.end();
  await app.close();
});

describe('user-owned auth tables', () => {
  it('a user only sees and writes their own passkeys', async () => {
    await withUser(app.db, alice.userId, (tx) =>
      tx.insert(passkeys).values({
        id: `cred-${secret()}`,
        userId: alice.userId,
        name: 'laptop',
        publicKey: 'pk',
        deviceType: 'multiDevice',
        backedUp: true,
      }),
    );
    const seenByBob = await withUser(app.db, bob.userId, (tx) => tx.select().from(passkeys));
    expect(seenByBob).toEqual([]);
    const seenByAlice = await withUser(app.db, alice.userId, (tx) => tx.select().from(passkeys));
    expect(seenByAlice).toHaveLength(1);

    await expectDbRefusal(
      withUser(app.db, bob.userId, (tx) =>
        tx.insert(passkeys).values({
          id: `cred-${secret()}`,
          userId: alice.userId,
          name: 'planted',
          publicKey: 'pk',
          deviceType: 'singleDevice',
          backedUp: false,
        }),
      ),
      /row-level security/,
      '42501',
    );
  });

  it('nothing is visible without a user context', async () => {
    await insertSession(alice.userId);
    expect(await app.db.select().from(sessions)).toEqual([]);
    expect(await app.db.select().from(recoveryCodes)).toEqual([]);
  });

  it('auth events are append-only for the application role', async () => {
    await withUser(app.db, alice.userId, (tx) => tx.insert(authEvents).values({ userId: alice.userId, type: 'test' }));
    await expectDbRefusal(
      withUser(app.db, alice.userId, (tx) => tx.delete(authEvents)),
      /permission denied/,
      '42501',
    );
  });
});

describe('session_resolve', () => {
  it('resolves a live session without any context', async () => {
    const tokenHash = await insertSession(alice.userId);
    expect(await resolve(tokenHash)).toMatchObject({ userId: alice.userId, method: 'passkey' });
  });

  it('ignores unknown, revoked, expired and idle-expired sessions', async () => {
    const past = new Date(Date.now() - 1000);
    const revoked = await insertSession(alice.userId, { revokedAt: past });
    const expired = await insertSession(alice.userId, { expiresAt: past });
    const idle = await insertSession(alice.userId, { idleExpiresAt: past });
    for (const tokenHash of [hash('unknown'), revoked, expired, idle]) {
      expect(await resolve(tokenHash)).toBeUndefined();
    }
  });

  it('slides the idle expiry, never beyond the absolute expiry', async () => {
    const absolute = new Date(Date.now() + 600_000);
    const tokenHash = await insertSession(alice.userId, {
      expiresAt: absolute,
      idleExpiresAt: new Date(Date.now() + 60_000),
      lastSeenAt: new Date(Date.now() - 120_000),
    });
    await resolve(tokenHash, 3600);
    const { rows } = await owner.query<{ idle: Date }>(
      'SELECT idle_expires_at AS idle FROM sessions WHERE token_hash = $1',
      [tokenHash],
    );
    expect(rows[0]?.idle.getTime()).toBe(absolute.getTime());
  });
});

describe('recovery_code_redeem', () => {
  it('returns the owner once, then nothing', async () => {
    const code = secret();
    await withUser(app.db, bob.userId, (tx) =>
      tx.insert(recoveryCodes).values({ userId: bob.userId, codeHash: hash(code) }),
    );
    const redeem = (): Promise<string | undefined> => redeemRecoveryCode(app.db, hash(code));
    expect(await redeem()).toBe(bob.userId);
    expect(await redeem()).toBeUndefined();
  });
});

describe('bootstrap tokens', () => {
  const check = (tokenHash: string): Promise<boolean> => isBootstrapTokenValid(app.db, tokenHash);
  const consume = (tokenHash: string, userId: string): Promise<boolean> =>
    consumeBootstrapToken(app.db, tokenHash, userId);

  it('can be checked and consumed exactly once', async () => {
    const tokenHash = hash(secret());
    await createBootstrapToken(inject('ownerUrl'), tokenHash, new Date(Date.now() + 600_000));
    expect(await check(tokenHash)).toBe(true);
    expect(await consume(tokenHash, alice.userId)).toBe(true);
    expect(await check(tokenHash)).toBe(false);
    expect(await consume(tokenHash, bob.userId)).toBe(false);
  });

  it('expired tokens are refused', async () => {
    const tokenHash = hash(secret());
    await owner.query(
      `INSERT INTO bootstrap_tokens (token_hash, expires_at) VALUES ($1, now() - interval '1 second')`,
      [tokenHash],
    );
    expect(await check(tokenHash)).toBe(false);
    expect(await consume(tokenHash, alice.userId)).toBe(false);
  });

  it('the table itself is not readable by the application role', async () => {
    await expectDbRefusal(app.db.execute(sql`select * from bootstrap_tokens`), /permission denied/, '42501');
  });
});
