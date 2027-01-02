import {
  ceremonyStart,
  deviceLinkOptionsBody,
  deviceLinkVerifyBody,
  loginVerifyBody,
  reauthResponse,
  reauthVerifyBody,
  recoveryCodesResponse,
  recoveryLoginBody,
  setupOptionsBody,
  setupVerifyBody,
  signupStatus,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.ts';
import type { DeviceLinkService } from '../auth/device-link-service.ts';
import { clearSessionCookie, clientInfo, requireSession, setSessionCookie } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

export interface AuthRouteDeps {
  auth: AuthService;
  deviceLinks: DeviceLinkService;
}

export function authRoutes({ auth, deviceLinks }: AuthRouteDeps, perMinute: number): FastifyPluginCallbackZod {
  /** Sign-in endpoints are rate limited per IP much more strictly than the rest of the API. */
  const strict = { rateLimit: { max: perMinute, timeWindow: '1 minute' } };
  return (app, _options, done) => {
    app.get('/auth/signup', { schema: { tags: ['auth'], response: { 200: signupStatus } } }, async () => ({
      open: await auth.isSignupOpen(),
    }));

    app.post(
      '/auth/setup/options',
      { config: strict, schema: { tags: ['auth'], body: setupOptionsBody, response: { 200: ceremonyStart } } },
      async (request) => auth.startSetup(request.body),
    );

    app.post(
      '/auth/setup/verify',
      { config: strict, schema: { tags: ['auth'], body: setupVerifyBody, response: { 200: recoveryCodesResponse } } },
      async (request, reply) => {
        const result = await auth.finishSetup(request.body.flowId, request.body.credential, clientInfo(request));
        setSessionCookie(reply, result.session);
        return { recoveryCodes: result.recoveryCodes };
      },
    );

    app.post(
      '/auth/device-link/options',
      { config: strict, schema: { tags: ['auth'], body: deviceLinkOptionsBody, response: { 200: ceremonyStart } } },
      async (request) => deviceLinks.start(request.body.token),
    );

    app.post(
      '/auth/device-link/verify',
      { config: strict, schema: { tags: ['auth'], body: deviceLinkVerifyBody, response: { 200: ok } } },
      async (request, reply) => {
        const { flowId, name, credential } = request.body;
        const session = await deviceLinks.finish(flowId, name, credential, clientInfo(request));
        setSessionCookie(reply, session);
        return { ok: true as const };
      },
    );

    app.post(
      '/auth/login/options',
      { config: strict, schema: { tags: ['auth'], response: { 200: ceremonyStart } } },
      async () => auth.startLogin(),
    );

    app.post(
      '/auth/login/verify',
      { config: strict, schema: { tags: ['auth'], body: loginVerifyBody, response: { 200: ok } } },
      async (request, reply) => {
        const session = await auth.finishLogin(request.body.flowId, request.body.credential, clientInfo(request));
        setSessionCookie(reply, session);
        return { ok: true as const };
      },
    );

    app.post(
      '/auth/recovery',
      { config: strict, schema: { tags: ['auth'], body: recoveryLoginBody, response: { 200: ok } } },
      async (request, reply) => {
        const session = await auth.loginWithRecoveryCode(request.body.code, clientInfo(request));
        setSessionCookie(reply, session);
        return { ok: true as const };
      },
    );

    app.post(
      '/auth/reauth/options',
      { config: strict, schema: { tags: ['auth'], response: { 200: ceremonyStart } } },
      async (request) => auth.startReauth(requireSession(request)),
    );

    app.post(
      '/auth/reauth/verify',
      { config: strict, schema: { tags: ['auth'], body: reauthVerifyBody, response: { 200: reauthResponse } } },
      async (request) => {
        const ctx = requireSession(request);
        const until = await auth.finishReauth(ctx, request.body.flowId, request.body.credential, clientInfo(request));
        return { reauthUntil: until.toISOString() };
      },
    );

    app.post('/auth/logout', { schema: { tags: ['auth'], response: { 200: ok } } }, async (request, reply) => {
      if (request.authSession) await auth.logout(request.authSession, clientInfo(request));
      clearSessionCookie(reply);
      return { ok: true as const };
    });
    done();
  };
}
