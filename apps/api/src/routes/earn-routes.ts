import { earnQuery, earnResponse, tenantParams } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { requireSession } from '../http/session.ts';
import type { EarnService } from '../portfolio/earn-service.ts';

/** Rewards earned by the wallets of a workspace (Fase 3, block 3b). */
export function earnRoutes(earn: EarnService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/earn',
      {
        schema: { tags: ['portfolio'], params: tenantParams, querystring: earnQuery, response: { 200: earnResponse } },
      },
      async (request) => earn.earn(requireSession(request), request.params.tenantId, request.query),
    );
    done();
  };
}
