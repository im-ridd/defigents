import type { SessionPolicy } from '../config.ts';
import { ReauthRequiredError } from '../errors.ts';
import { randomToken, sha256Hex } from './crypto.ts';
import type { NewSession, SessionMethod } from './repository.ts';

/** The authenticated session behind a request. */
export interface SessionContext {
  sessionId: string;
  userId: string;
  method: string;
  expiresAt: Date;
  reauthAt: Date | null;
}

/** A session just opened: `token` goes into the cookie and is never stored server-side. */
export interface IssuedSession {
  token: string;
  sessionId: string;
  expiresAt: Date;
}

export interface SessionDraft {
  token: string;
  row: NewSession;
}

/** Cookie tokens are 32 random bytes in base64url: anything else is rejected without a query. */
const TOKEN_SHAPE = /^[\w-]{43}$/;

export function isWellFormedToken(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}

export function hashSessionToken(token: string): string {
  return sha256Hex(token);
}

export function draftSession(method: SessionMethod, policy: SessionPolicy, now: Date, reauthed: boolean): SessionDraft {
  const token = randomToken();
  return {
    token,
    row: {
      tokenHash: hashSessionToken(token),
      method,
      expiresAt: new Date(now.getTime() + policy.maxSeconds * 1000),
      idleExpiresAt: new Date(now.getTime() + Math.min(policy.idleSeconds, policy.maxSeconds) * 1000),
      reauthAt: reauthed ? now : null,
    },
  };
}

/** Until when sensitive actions are allowed, or null if a new re-authentication is needed. */
export function reauthUntil(ctx: SessionContext, policy: SessionPolicy, now: Date): Date | null {
  if (ctx.reauthAt === null) return null;
  const until = new Date(ctx.reauthAt.getTime() + policy.reauthSeconds * 1000);
  return until > now ? until : null;
}

export function requireRecentReauth(ctx: SessionContext, policy: SessionPolicy, now: Date): void {
  if (reauthUntil(ctx, policy, now) === null) throw new ReauthRequiredError();
}
