import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../auth/auth-service.ts';
import type { ClientInfo } from '../auth/repository.ts';
import type { IssuedSession, SessionContext } from '../auth/session.ts';
import { AuthenticationRequiredError, OriginRejectedError } from '../errors.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Session resolved from the cookie, or null when signed out. */
    authSession: SessionContext | null;
  }
}

/**
 * `__Host-` prefix: the browser only accepts the cookie if Secure, Path=/ and without Domain,
 * so no subdomain can set or override it. Browsers treat http://localhost as secure, so the
 * same cookie works in local development.
 */
export const SESSION_COOKIE = '__Host-dg_session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_USER_AGENT = 300;

export function setSessionCookie(reply: FastifyReply, session: IssuedSession): void {
  reply.setCookie(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    expires: session.expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
}

export function clientInfo(request: FastifyRequest): ClientInfo {
  return { ip: request.ip, userAgent: request.headers['user-agent']?.slice(0, MAX_USER_AGENT) ?? null };
}

export function requireSession(request: FastifyRequest): SessionContext {
  if (!request.authSession) throw new AuthenticationRequiredError();
  return request.authSession;
}

/**
 * CSRF defence in depth, on top of SameSite=Strict: every state-changing request must come
 * from the web app's exact origin (browsers always send Origin on POST/PUT/PATCH/DELETE).
 */
export function registerOriginGuard(app: FastifyInstance, webOrigin: string): void {
  app.addHook('onRequest', (request, _reply, done) => {
    const allowed = SAFE_METHODS.has(request.method) || request.headers.origin === webOrigin;
    done(allowed ? undefined : new OriginRejectedError());
  });
}

export function registerSessionResolution(app: FastifyInstance, auth: AuthService): void {
  app.decorateRequest('authSession', null);
  app.addHook('onRequest', async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    request.authSession = token ? ((await auth.authenticate(token)) ?? null) : null;
  });
}
