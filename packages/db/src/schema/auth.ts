import { sql } from 'drizzle-orm';
import { bigint, boolean, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './tenancy.ts';

/**
 * Authentication (ADR 0006). These tables belong to a USER, not to a tenant: RLS filters them on
 * `app.current_user_id()`. Lookups that happen before the user is known (session cookie, recovery
 * code, bootstrap link) go through narrow SECURITY DEFINER functions (security migration).
 */

/** WebAuthn credentials. `id` is the credential ID (base64url) chosen by the authenticator. */
export const passkeys = pgTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** COSE public key, base64url. */
    publicKey: text('public_key').notNull(),
    /** Signature counter (uint32); 0 for most synced passkeys. */
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** `multiDevice` = synced passkey (iCloud, Google, Windows...), `singleDevice` = hardware key. */
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('passkeys_user_idx').on(t.userId)],
);

/** Server-side sessions. The cookie carries a random token; only its SHA-256 is stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** How the session was opened: passkey, recovery code or the bootstrap link. */
    method: text('method').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute expiry: never extended. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Sliding expiry, pushed forward on activity but never past `expiresAt`. */
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    /** Last re-authentication: sensitive actions require it to be recent. */
    reauthAt: timestamp('reauth_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Single-use recovery codes; only their SHA-256 is stored. */
export const recoveryCodes = pgTable(
  'recovery_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('recovery_codes_user_idx').on(t.userId)],
);

/** Security events of a user (logins, passkeys added or removed...). Append-only for the app role. */
export const authEvents = pgTable(
  'auth_events',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    type: text('type').notNull(),
    data: jsonb('data')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_events_user_created_idx').on(t.userId, t.createdAt)],
);

/**
 * One-time links that add a new device (passkey) to an existing user, e.g. their phone (ADR 0015).
 * Created by the signed-in user under RLS; used before sign-in through the lookup functions.
 */
export const deviceLinks = pgTable(
  'device_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('device_links_user_idx').on(t.userId)],
);

/**
 * GLOBAL table: one-time links that create a new user and their own workspace.
 * - From the CLI (`created_by` null): written by the owner connection.
 * - Invites from the site (`created_by` = inviter): written by the invite functions.
 * The app role has no privileges and only calls the SECURITY DEFINER functions.
 */
export const bootstrapTokens = pgTable(
  'bootstrap_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    /** Public handle of an invite, to list and revoke it without exposing the hash. */
    id: uuid('id').notNull().unique().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    usedBy: uuid('used_by'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'cascade' }),
    /** Who the invite is for, written by the inviter (e.g. a first name). */
    note: text('note'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('bootstrap_tokens_created_by_idx').on(t.createdBy)],
);

/**
 * Whether anybody may make an account without an invite (ADR 0014): the operator's newest choice counts, and without
 * one sign-up is closed. Global.
 */
export const signupChoices = pgTable('signup_choices', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  open: boolean('open').notNull(),
  chosenAt: timestamp('chosen_at', { withTimezone: true }).notNull().defaultNow(),
});
