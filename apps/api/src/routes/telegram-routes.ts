import { telegramLinkResponse, telegramMutedBody, telegramResponse } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { TelegramService } from '../alerts/telegram-service.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

/** The user's Telegram chat for alerts (ADR 0043), on the Telegram alerts page. */
export function telegramRoutes(telegram: TelegramService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get('/security/telegram', { schema: { tags: ['security'], response: { 200: telegramResponse } } }, (request) =>
      telegram.status(requireSession(request)),
    );

    app.post(
      '/security/telegram/link',
      { schema: { tags: ['security'], response: { 200: telegramLinkResponse } } },
      (request) => telegram.createLink(requireSession(request)),
    );

    app.delete('/security/telegram', { schema: { tags: ['security'], response: { 200: ok } } }, async (request) => {
      await telegram.unlink(requireSession(request));
      return { ok: true as const };
    });

    app.put(
      '/security/telegram/muted',
      { schema: { tags: ['security'], body: telegramMutedBody, response: { 200: ok } } },
      async (request) => {
        await telegram.setMuted(requireSession(request), request.body.muted);
        return { ok: true as const };
      },
    );

    done();
  };
}
