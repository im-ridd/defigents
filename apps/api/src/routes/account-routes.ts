import {
  addPasskeyVerifyBody,
  auditParams,
  auditQuery,
  auditResponse,
  ceremonyStart,
  createInviteBody,
  createInviteResponse,
  deviceLinkResponse,
  idParam,
  invitesResponse,
  signupStatus,
  meResponse,
  passkeySummary,
  recoveryCodesResponse,
  securityResponse,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AccountService } from '../account/account-service.ts';
import type { AuthService } from '../auth/auth-service.ts';
import type { CredentialService } from '../auth/credential-service.ts';
import type { DeviceLinkService } from '../auth/device-link-service.ts';
import type { InviteService } from '../auth/invite-service.ts';
import { clientInfo, requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

const iso = (date: Date): string => date.toISOString();
const isoOrNull = (date: Date | null): string | null => (date === null ? null : date.toISOString());

export interface AccountRouteDeps {
  auth: AuthService;
  credentials: CredentialService;
  account: AccountService;
  invites: InviteService;
  deviceLinks: DeviceLinkService;
}

/** Profile, security settings (passkeys, recovery codes, sessions), invites and the workspace audit log. */
export function accountRoutes({
  auth,
  credentials,
  account,
  invites,
  deviceLinks,
}: AccountRouteDeps): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get('/me', { schema: { tags: ['account'], response: { 200: meResponse } } }, async (request) => {
      const ctx = requireSession(request);
      const profile = await account.profile(ctx.userId);
      return {
        ...profile,
        session: {
          id: ctx.sessionId,
          method: ctx.method,
          expiresAt: iso(ctx.expiresAt),
          reauthUntil: isoOrNull(auth.reauthUntil(ctx)),
        },
      };
    });

    app.get('/security', { schema: { tags: ['security'], response: { 200: securityResponse } } }, async (request) => {
      const ctx = requireSession(request);
      const overview = await credentials.overview(ctx);
      return {
        passkeys: overview.passkeys.map((p) => ({
          ...p,
          createdAt: iso(p.createdAt),
          lastUsedAt: isoOrNull(p.lastUsedAt),
        })),
        recoveryCodesRemaining: overview.recoveryCodesRemaining,
        sessions: overview.sessions.map((s) => ({
          ...s,
          current: s.id === ctx.sessionId,
          createdAt: iso(s.createdAt),
          lastSeenAt: iso(s.lastSeenAt),
        })),
        events: overview.events.map((e) => ({ ...e, createdAt: iso(e.createdAt) })),
      };
    });

    app.post(
      '/security/passkeys/options',
      { schema: { tags: ['security'], response: { 200: ceremonyStart } } },
      async (request) => credentials.startAddPasskey(requireSession(request)),
    );

    app.post(
      '/security/passkeys/verify',
      { schema: { tags: ['security'], body: addPasskeyVerifyBody, response: { 200: passkeySummary } } },
      async (request) => credentials.finishAddPasskey(requireSession(request), request.body, clientInfo(request)),
    );

    app.delete(
      '/security/passkeys/:id',
      { schema: { tags: ['security'], params: idParam, response: { 200: ok } } },
      async (request) => {
        await credentials.removePasskey(requireSession(request), request.params.id, clientInfo(request));
        return { ok: true as const };
      },
    );

    app.post(
      '/security/recovery-codes',
      { schema: { tags: ['security'], response: { 200: recoveryCodesResponse } } },
      async (request) => ({
        recoveryCodes: await credentials.regenerateRecoveryCodes(requireSession(request), clientInfo(request)),
      }),
    );

    app.delete(
      '/security/sessions/:id',
      { schema: { tags: ['security'], params: z.object({ id: z.uuid() }), response: { 200: ok } } },
      async (request) => {
        await auth.revokeSession(requireSession(request), request.params.id, clientInfo(request));
        return { ok: true as const };
      },
    );

    app.post(
      '/security/device-links',
      { schema: { tags: ['security'], response: { 200: deviceLinkResponse } } },
      async (request) => deviceLinks.create(requireSession(request), clientInfo(request)),
    );

    app.get('/invites', { schema: { tags: ['invites'], response: { 200: invitesResponse } } }, async (request) =>
      invites.list(requireSession(request)),
    );

    app.post(
      '/invites',
      { schema: { tags: ['invites'], body: createInviteBody, response: { 200: createInviteResponse } } },
      async (request) => invites.create(requireSession(request), request.body.note, clientInfo(request)),
    );

    app.put(
      '/invites/signup',
      { schema: { tags: ['invites'], body: signupStatus, response: { 200: invitesResponse } } },
      async (request) => invites.chooseSignup(requireSession(request), request.body.open, clientInfo(request)),
    );

    app.delete(
      '/invites/:id',
      { schema: { tags: ['invites'], params: z.object({ id: z.uuid() }), response: { 200: ok } } },
      async (request) => {
        await invites.revoke(requireSession(request), request.params.id, clientInfo(request));
        return { ok: true as const };
      },
    );

    app.get(
      '/tenants/:tenantId/audit',
      { schema: { tags: ['audit'], params: auditParams, querystring: auditQuery, response: { 200: auditResponse } } },
      async (request) => {
        const ctx = requireSession(request);
        const { before, limit } = request.query;
        const page = await account.auditLog(ctx.userId, request.params.tenantId, {
          before: before === undefined ? undefined : BigInt(before),
          limit,
        });
        return {
          entries: page.entries.map((e) => ({ ...e, seq: e.seq.toString(), createdAt: iso(e.createdAt) })),
          chain: {
            intact: page.brokenAt === undefined,
            brokenAt: page.brokenAt === undefined ? null : page.brokenAt.toString(),
          },
        };
      },
    );
    done();
  };
}
