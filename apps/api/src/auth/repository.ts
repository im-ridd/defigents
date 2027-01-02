import {
  chooseSignup,
  consumeBootstrapToken,
  consumeDeviceLink,
  createInvite,
  databaseError,
  deviceLinkOwner,
  inviteAllowed,
  isBootstrapTokenValid,
  isSignupOpen,
  listInvites,
  recordAudit,
  redeemRecoveryCode,
  resolveSession,
  revokeInvite,
  schema,
  takeOpenSignup,
  withTenant,
  withUser,
  type Database,
  type InviteRecord,
  type ResolvedSession,
  type Transaction,
} from '@defigents/db';
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import {
  ForbiddenError,
  InviteLimitError,
  InvalidBootstrapLinkError,
  InvalidDeviceLinkError,
  LastPasskeyError,
  NotFoundError,
  SignupClosedError,
} from '../errors.ts';
import type { CredentialRef, StoredPasskey, VerifiedPasskey } from './webauthn.ts';

const { authEvents, deviceLinks, memberships, passkeys, recoveryCodes, sessions, tenants, users } = schema;

/** Where a request comes from, recorded with sessions and security events. */
export interface ClientInfo {
  ip: string;
  userAgent: string | null;
}

export type SessionMethod = 'passkey' | 'recovery' | 'setup' | 'device-link';

export interface NewSession {
  tokenHash: string;
  method: SessionMethod;
  expiresAt: Date;
  idleExpiresAt: Date;
  reauthAt: Date | null;
}

export interface SecurityEvent {
  type: string;
  data?: Record<string, unknown>;
}

export interface NamedPasskey extends VerifiedPasskey {
  name: string;
}

export interface OwnerWorkspace {
  /** Of the link they come with; null for who comes without one. */
  tokenHash: string | null;
  userId: string;
  tenantId: string;
  displayName: string;
  workspaceName: string;
  passkey: NamedPasskey;
  recoveryCodeHashes: string[];
  session: NewSession;
}

export interface SecurityOverview {
  passkeys: {
    id: string;
    name: string;
    deviceType: string;
    backedUp: boolean;
    createdAt: Date;
    lastUsedAt: Date | null;
  }[];
  recoveryCodesRemaining: number;
  sessions: {
    id: string;
    method: string;
    createdAt: Date;
    lastSeenAt: Date;
    userAgent: string | null;
    ip: string | null;
  }[];
  events: { type: string; createdAt: Date; ip: string | null; userAgent: string | null }[];
}

const EVENTS_SHOWN = 20;

/** SQLSTATE raised by app.invite_create (migration 0012). */
const INSUFFICIENT_PRIVILEGE = '42501';
const PROGRAM_LIMIT_EXCEEDED = '54000';

async function insertEvent(tx: Transaction, userId: string, client: ClientInfo, event: SecurityEvent): Promise<void> {
  await tx.insert(authEvents).values({
    userId,
    type: event.type,
    data: event.data ?? {},
    ip: client.ip,
    userAgent: client.userAgent,
  });
}

async function insertSession(
  tx: Transaction,
  userId: string,
  client: ClientInfo,
  session: NewSession,
): Promise<string> {
  const [row] = await tx
    .insert(sessions)
    .values({ userId, ...session, ip: client.ip, userAgent: client.userAgent })
    .returning({ id: sessions.id });
  if (!row) throw new Error('session insert returned no row');
  return row.id;
}

function passkeyRow(userId: string, passkey: NamedPasskey): typeof passkeys.$inferInsert {
  return {
    id: passkey.id,
    userId,
    name: passkey.name,
    publicKey: passkey.publicKey,
    counter: passkey.counter,
    transports: passkey.transports,
    deviceType: passkey.deviceType,
    backedUp: passkey.backedUp,
  };
}

/** Uses the link up, or passes through the open sign-up: in the transaction that makes the account. */
async function letIn(tx: Transaction, { tokenHash, userId, displayName }: OwnerWorkspace): Promise<void> {
  if (tokenHash === null) {
    if (!(await takeOpenSignup(tx, displayName))) throw new SignupClosedError();
  } else if (!(await consumeBootstrapToken(tx, tokenHash, userId))) {
    throw new InvalidBootstrapLinkError();
  }
}

/** Persistence of the authentication use cases. Every query runs under RLS (`withUser`/`withTenant`). */
export class AuthRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  isBootstrapTokenValid(tokenHash: string): Promise<boolean> {
    return isBootstrapTokenValid(this.#db, tokenHash);
  }

  isSignupOpen(): Promise<boolean> {
    return isSignupOpen(this.#db);
  }

  async chooseSignup(userId: string, open: boolean, client: ClientInfo): Promise<void> {
    await withUser(this.#db, userId, async (tx) => {
      if (!(await chooseSignup(tx, open))) throw new ForbiddenError();
      await insertEvent(tx, userId, client, { type: open ? 'signup.opened' : 'signup.closed' });
    });
  }

  /** First access: consumes the link and creates user, workspace, passkey, codes and session atomically. */
  async createOwnerWorkspace(input: OwnerWorkspace, client: ClientInfo): Promise<string> {
    const ctx = { tenantId: input.tenantId, userId: input.userId };
    return withTenant(this.#db, ctx, async (tx) => {
      await letIn(tx, input);
      await tx.insert(users).values({ id: input.userId, displayName: input.displayName });
      await tx.insert(tenants).values({ id: input.tenantId, name: input.workspaceName });
      await tx.insert(memberships).values({ tenantId: input.tenantId, userId: input.userId, role: 'owner' });
      await tx.insert(passkeys).values(passkeyRow(input.userId, input.passkey));
      await tx
        .insert(recoveryCodes)
        .values(input.recoveryCodeHashes.map((codeHash) => ({ userId: input.userId, codeHash })));
      const sessionId = await insertSession(tx, input.userId, client, input.session);
      await insertEvent(tx, input.userId, client, { type: 'account.created' });
      await recordAudit(tx, ctx, { action: 'workspace.created', target: input.tenantId });
      return sessionId;
    });
  }

  /** Replaces the user's unused device links with a new one (ADR 0015). */
  createDeviceLink(userId: string, tokenHash: string, expiresAt: Date, client: ClientInfo): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      await tx.delete(deviceLinks).where(isNull(deviceLinks.usedAt));
      await tx.insert(deviceLinks).values({ userId, tokenHash, expiresAt });
      await insertEvent(tx, userId, client, { type: 'device_link.created' });
    });
  }

  /** Owner of a valid device link, read before sign-in. */
  deviceLinkOwner(tokenHash: string): Promise<string | undefined> {
    return deviceLinkOwner(this.#db, tokenHash);
  }

  /** Consumes the link, adds the new device's passkey and signs that device in, atomically. */
  async addDeviceFromLink(
    input: { tokenHash: string; userId: string; passkey: NamedPasskey; session: NewSession },
    client: ClientInfo,
  ): Promise<string> {
    return withUser(this.#db, input.userId, async (tx) => {
      if ((await consumeDeviceLink(tx, input.tokenHash)) !== input.userId) throw new InvalidDeviceLinkError();
      await tx.insert(passkeys).values(passkeyRow(input.userId, input.passkey));
      await insertEvent(tx, input.userId, client, {
        type: 'passkey.added',
        data: { name: input.passkey.name, via: 'device-link' },
      });
      const sessionId = await insertSession(tx, input.userId, client, input.session);
      await insertEvent(tx, input.userId, client, { type: 'login.device-link' });
      return sessionId;
    });
  }

  async findPasskey(userId: string, credentialId: string): Promise<StoredPasskey | undefined> {
    const [row] = await withUser(this.#db, userId, (tx) =>
      tx.select().from(passkeys).where(eq(passkeys.id, credentialId)).limit(1),
    );
    return row && { id: row.id, publicKey: row.publicKey, counter: row.counter, transports: row.transports };
  }

  async displayName(userId: string): Promise<string> {
    const [row] = await withUser(this.#db, userId, (tx) =>
      tx.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId)),
    );
    if (!row) throw new NotFoundError('User not found');
    return row.displayName;
  }

  listPasskeyRefs(userId: string): Promise<CredentialRef[]> {
    return withUser(this.#db, userId, (tx) =>
      tx.select({ id: passkeys.id, transports: passkeys.transports }).from(passkeys),
    );
  }

  /** Creates a session and logs the event; `usedPasskey` records the new signature counter. */
  openSession(
    userId: string,
    session: NewSession,
    client: ClientInfo,
    event: SecurityEvent,
    usedPasskey?: { id: string; counter: number },
  ): Promise<string> {
    return withUser(this.#db, userId, async (tx) => {
      if (usedPasskey) {
        await tx
          .update(passkeys)
          .set({ counter: usedPasskey.counter, lastUsedAt: new Date() })
          .where(eq(passkeys.id, usedPasskey.id));
      }
      const sessionId = await insertSession(tx, userId, client, session);
      await insertEvent(tx, userId, client, event);
      return sessionId;
    });
  }

  resolveSession(tokenHash: string, idleSeconds: number): Promise<ResolvedSession | undefined> {
    return resolveSession(this.#db, tokenHash, idleSeconds);
  }

  redeemRecoveryCode(codeHash: string): Promise<string | undefined> {
    return redeemRecoveryCode(this.#db, codeHash);
  }

  async markReauth(
    userId: string,
    sessionId: string,
    usedPasskey: { id: string; counter: number },
    client: ClientInfo,
  ): Promise<Date> {
    const at = new Date();
    await withUser(this.#db, userId, async (tx) => {
      await tx
        .update(passkeys)
        .set({ counter: usedPasskey.counter, lastUsedAt: at })
        .where(eq(passkeys.id, usedPasskey.id));
      await tx.update(sessions).set({ reauthAt: at }).where(eq(sessions.id, sessionId));
      await insertEvent(tx, userId, client, { type: 'reauth' });
    });
    return at;
  }

  /** Revokes one of the user's sessions; false if it does not exist or is already revoked. */
  revokeSession(userId: string, sessionId: string, client: ClientInfo, event: SecurityEvent): Promise<boolean> {
    return withUser(this.#db, userId, async (tx) => {
      const updated = await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      if (updated.length === 0) return false;
      await insertEvent(tx, userId, client, event);
      return true;
    });
  }

  addPasskey(userId: string, passkey: NamedPasskey, client: ClientInfo): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      await tx.insert(passkeys).values(passkeyRow(userId, passkey));
      await insertEvent(tx, userId, client, { type: 'passkey.added', data: { name: passkey.name } });
    });
  }

  /** Removes a passkey, refusing to remove the last one (the account would become unreachable). */
  removePasskey(userId: string, passkeyId: string, client: ClientInfo): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      const rows = await tx.select({ id: passkeys.id, name: passkeys.name }).from(passkeys).for('update');
      const target = rows.find((row) => row.id === passkeyId);
      if (!target) throw new NotFoundError('Passkey not found');
      if (rows.length <= 1) throw new LastPasskeyError();
      await tx.delete(passkeys).where(eq(passkeys.id, passkeyId));
      await insertEvent(tx, userId, client, { type: 'passkey.removed', data: { name: target.name } });
    });
  }

  /** Invalidates every previous recovery code and stores the new ones. */
  replaceRecoveryCodes(userId: string, codeHashes: string[], client: ClientInfo): Promise<void> {
    return withUser(this.#db, userId, async (tx) => {
      await tx.delete(recoveryCodes);
      await tx.insert(recoveryCodes).values(codeHashes.map((codeHash) => ({ userId, codeHash })));
      await insertEvent(tx, userId, client, { type: 'recovery_codes.regenerated' });
    });
  }

  securityOverview(userId: string): Promise<SecurityOverview> {
    return withUser(this.#db, userId, async (tx) => {
      const now = new Date();
      const passkeyRows = await tx
        .select({
          id: passkeys.id,
          name: passkeys.name,
          deviceType: passkeys.deviceType,
          backedUp: passkeys.backedUp,
          createdAt: passkeys.createdAt,
          lastUsedAt: passkeys.lastUsedAt,
        })
        .from(passkeys)
        .orderBy(passkeys.createdAt);
      const [codes] = await tx.select({ n: count() }).from(recoveryCodes).where(isNull(recoveryCodes.usedAt));
      const sessionRows = await tx
        .select({
          id: sessions.id,
          method: sessions.method,
          createdAt: sessions.createdAt,
          lastSeenAt: sessions.lastSeenAt,
          userAgent: sessions.userAgent,
          ip: sessions.ip,
        })
        .from(sessions)
        .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.idleExpiresAt, now)))
        .orderBy(desc(sessions.lastSeenAt));
      const events = await tx
        .select({
          type: authEvents.type,
          createdAt: authEvents.createdAt,
          ip: authEvents.ip,
          userAgent: authEvents.userAgent,
        })
        .from(authEvents)
        .orderBy(desc(authEvents.createdAt), desc(authEvents.id))
        .limit(EVENTS_SHOWN);
      return {
        passkeys: passkeyRows,
        recoveryCodesRemaining: codes?.n ?? 0,
        sessions: sessionRows,
        events,
      };
    });
  }

  /** Invites of the user (ADR 0014) and whether they may create more. */
  invites(userId: string): Promise<{ allowed: boolean; invites: InviteRecord[] }> {
    return withUser(this.#db, userId, async (tx) => ({
      allowed: await inviteAllowed(tx),
      invites: await listInvites(tx),
    }));
  }

  /** Stores an invite by token hash and logs the event; returns the stored invite. */
  async createInvite(
    userId: string,
    tokenHash: string,
    note: string | null,
    client: ClientInfo,
  ): Promise<InviteRecord> {
    try {
      return await withUser(this.#db, userId, async (tx) => {
        const id = await createInvite(tx, tokenHash, note);
        await insertEvent(tx, userId, client, { type: 'invite.created', data: { inviteId: id } });
        const created = (await listInvites(tx)).find((invite) => invite.id === id);
        if (!created) throw new Error('created invite not listed');
        return created;
      });
    } catch (error) {
      const code = databaseError(error)?.code;
      if (code === INSUFFICIENT_PRIVILEGE) throw new ForbiddenError('This account cannot invite other people');
      if (code === PROGRAM_LIMIT_EXCEEDED) throw new InviteLimitError();
      throw error;
    }
  }

  async revokeInvite(userId: string, inviteId: string, client: ClientInfo): Promise<void> {
    await withUser(this.#db, userId, async (tx) => {
      if (!(await revokeInvite(tx, inviteId))) throw new NotFoundError('Invite not found or no longer open');
      await insertEvent(tx, userId, client, { type: 'invite.revoked', data: { inviteId } });
    });
  }
}
