import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  consumeBootstrapToken,
  consumeDeviceLink,
  createBootstrapToken,
  deviceLinkOwner,
  isBootstrapTokenValid,
  redeemRecoveryCode,
  resolveSession,
  type ResolvedSession,
} from '../src/auth-lookups.ts';
import type { DatabaseHandle } from '../src/client.ts';
import { withUser } from '../src/context.ts';
import {
  chooseSignup,
  createInvite,
  inviteAllowed,
  isSignupOpen,
  listInvites,
  MAX_PENDING_INVITES,
  revokeInvite,
  takeOpenSignup,
} from '../src/invites.ts';
import { authEvents, deviceLinks, passkeys, recoveryCodes, sessions } from '../src/schema/index.ts';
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

describe('invites', () => {
  const allowed = (userId: string): Promise<boolean> => withUser(app.db, userId, (tx) => inviteAllowed(tx));
  const invite = (userId: string, note: string | null = null): Promise<{ id: string; tokenHash: string }> => {
    const tokenHash = hash(secret());
    return withUser(app.db, userId, async (tx) => ({ id: await createInvite(tx, tokenHash, note), tokenHash }));
  };
  const list = (userId: string) => withUser(app.db, userId, (tx) => listInvites(tx));
  const revoke = (userId: string, id: string): Promise<boolean> =>
    withUser(app.db, userId, (tx) => revokeInvite(tx, id));

  /** A user whose account came from a CLI link, like the first user of a deployment. */
  async function cliUser(name: string): Promise<Workspace> {
    const ws = await createWorkspace(app.db, name);
    const tokenHash = hash(secret());
    await createBootstrapToken(inject('ownerUrl'), tokenHash, new Date(Date.now() + 600_000));
    expect(await consumeBootstrapToken(app.db, tokenHash, ws.userId)).toBe(true);
    return ws;
  }

  it('only users who joined from a CLI link may invite', async () => {
    const plain = await createWorkspace(app.db, 'plain');
    expect(await allowed(plain.userId)).toBe(false);
    await expectDbRefusal(invite(plain.userId), /not allowed/, '42501');
    const carol = await cliUser('carol');
    expect(await allowed(carol.userId)).toBe(true);
  });

  it('an invite opens one account, which cannot invite in turn', async () => {
    const carol = await cliUser('carol2');
    const { id, tokenHash } = await invite(carol.userId, '  Dave  ');
    const [listed] = await list(carol.userId);
    expect(listed).toMatchObject({ id, note: 'Dave', usedAt: null, revokedAt: null });
    const days = ((listed?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const dave = await createWorkspace(app.db, 'dave');
    expect(await isBootstrapTokenValid(app.db, tokenHash)).toBe(true);
    expect(await consumeBootstrapToken(app.db, tokenHash, dave.userId)).toBe(true);
    expect((await list(carol.userId))[0]?.usedAt).toBeInstanceOf(Date);
    expect(await allowed(dave.userId)).toBe(false);
    await expectDbRefusal(invite(dave.userId), /not allowed/, '42501');
    expect(await revoke(carol.userId, id)).toBe(false);
  });

  it('caps pending invites; revoking frees a slot and kills the link', async () => {
    const erin = await cliUser('erin');
    const created = [];
    for (let i = 0; i < MAX_PENDING_INVITES; i++) created.push(await invite(erin.userId));
    await expectDbRefusal(invite(erin.userId), /too many pending/, '54000');

    const first = created[0];
    if (!first) throw new Error('no invite');
    expect(await revoke(erin.userId, first.id)).toBe(true);
    expect(await revoke(erin.userId, first.id)).toBe(false);
    expect(await isBootstrapTokenValid(app.db, first.tokenHash)).toBe(false);
    expect(await consumeBootstrapToken(app.db, first.tokenHash, alice.userId)).toBe(false);
    await invite(erin.userId);
  });

  it('lets people in without an invite while the operator wants it, and at most 50 a day', async () => {
    const enter = (userId: string, name = 'Heidi'): Promise<boolean> =>
      withUser(app.db, userId, (tx) => takeOpenSignup(tx, name));
    const choose = (userId: string, open: boolean) => withUser(app.db, userId, (tx) => chooseSignup(tx, open));
    const operator = await cliUser('operator');
    const heidi = await createWorkspace(app.db, 'heidi');
    expect(await isSignupOpen(app.db)).toBe(false);
    expect(await enter(heidi.userId)).toBe(false);
    expect(await choose(heidi.userId, true)).toBe(false);
    expect(await choose(operator.userId, true)).toBe(true);
    expect(await isSignupOpen(app.db)).toBe(true);
    expect(await enter(heidi.userId)).toBe(true);
    expect(await allowed(heidi.userId)).toBe(false);
    // It is an invite already used of the first operator, with the name of who came.
    const { rows } = await owner.query(
      `SELECT note, created_by IS NOT NULL AS invited, used_at IS NOT NULL AS used FROM bootstrap_tokens WHERE used_by = $1`,
      [heidi.userId],
    );
    expect(rows).toEqual([{ note: 'Heidi', invited: true, used: true }]);

    await owner.query(
      `INSERT INTO bootstrap_tokens (token_hash, expires_at, used_at, used_by, created_by)
       SELECT 'signup:test-' || n, now(), now(), gen_random_uuid(), $1 FROM generate_series(1, 49) n`,
      [operator.userId],
    );
    const ivan = await createWorkspace(app.db, 'ivan');
    expect(await enter(ivan.userId)).toBe(false);
    await owner.query(`DELETE FROM bootstrap_tokens WHERE token_hash LIKE 'signup:test-%'`);
    expect(await enter(ivan.userId)).toBe(true);
    expect(await choose(operator.userId, false)).toBe(true);
    expect(await isSignupOpen(app.db)).toBe(false);
  });

  it('users only see and revoke their own invites', async () => {
    const frank = await cliUser('frank');
    const grace = await cliUser('grace');
    const { id } = await invite(frank.userId);
    expect(await list(grace.userId)).toEqual([]);
    expect(await revoke(grace.userId, id)).toBe(false);
    expect(await list(frank.userId)).toHaveLength(1);
  });
});

describe('device links', () => {
  const create = async (userId: string, validMs = 600_000): Promise<string> => {
    const tokenHash = hash(secret());
    await withUser(app.db, userId, (tx) =>
      tx.insert(deviceLinks).values({ userId, tokenHash, expiresAt: new Date(Date.now() + validMs) }),
    );
    return tokenHash;
  };

  it('resolve to their owner and work exactly once', async () => {
    const tokenHash = await create(alice.userId);
    expect(await deviceLinkOwner(app.db, tokenHash)).toBe(alice.userId);
    expect(await consumeDeviceLink(app.db, tokenHash)).toBe(alice.userId);
    expect(await deviceLinkOwner(app.db, tokenHash)).toBeUndefined();
    expect(await consumeDeviceLink(app.db, tokenHash)).toBeUndefined();
  });

  it('expired links and unknown hashes resolve to nobody', async () => {
    const tokenHash = await create(alice.userId, -1000);
    expect(await deviceLinkOwner(app.db, tokenHash)).toBeUndefined();
    expect(await consumeDeviceLink(app.db, tokenHash)).toBeUndefined();
    expect(await deviceLinkOwner(app.db, hash(secret()))).toBeUndefined();
  });

  it('a user only sees and creates their own links', async () => {
    await create(alice.userId);
    const bobSees = await withUser(app.db, bob.userId, (tx) => tx.select().from(deviceLinks));
    expect(bobSees.every((row) => row.userId === bob.userId)).toBe(true);
    await expectDbRefusal(
      withUser(app.db, bob.userId, (tx) =>
        tx.insert(deviceLinks).values({ userId: alice.userId, tokenHash: hash(secret()), expiresAt: new Date() }),
      ),
      /row-level security/,
      '42501',
    );
  });
});
