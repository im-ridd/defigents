import { addManualEntryBody, manualEntriesResponse, manualEntryParams, tenantParams } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../http/session.ts';
import type { ManualEntriesService } from '../portfolio/manual-entries.ts';

const ok = z.object({ ok: z.literal(true) });

/** Holdings entered by hand (Fase 1b, ADR 0022). */
export function manualRoutes(entries: ManualEntriesService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/manual-entries',
      { schema: { tags: ['portfolio'], params: tenantParams, response: { 200: manualEntriesResponse } } },
      async (request) => entries.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      '/tenants/:tenantId/manual-entries',
      { schema: { tags: ['portfolio'], params: tenantParams, body: addManualEntryBody, response: { 200: ok } } },
      async (request) => {
        await entries.add(requireSession(request), request.params.tenantId, request.body);
        return { ok: true as const };
      },
    );
    app.delete(
      '/tenants/:tenantId/manual-entries/:entryId',
      { schema: { tags: ['portfolio'], params: manualEntryParams, response: { 200: ok } } },
      async (request) => {
        await entries.remove(requireSession(request), request.params.tenantId, request.params.entryId);
        return { ok: true as const };
      },
    );
    done();
  };
}
