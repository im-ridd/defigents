import {
  earnQuery,
  earnResponse,
  positionsQuery,
  positionsResponse,
  tenantParams,
  yieldSuggestionsQuery,
  yieldSuggestionsResponse,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { requireSession } from '../http/session.ts';
import type { EarnService } from '../portfolio/earn-service.ts';
import type { YieldSuggestionsService } from '../portfolio/yield-suggestions-service.ts';
import type { PositionsService } from '../portfolio/positions-service.ts';

/** Rewards earned and positions of the wallets of a workspace (Fase 3). */
export function earnRoutes(
  earn: EarnService,
  positions: PositionsService,
  suggestions: YieldSuggestionsService,
): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/earn',
      {
        schema: { tags: ['portfolio'], params: tenantParams, querystring: earnQuery, response: { 200: earnResponse } },
      },
      async (request) => earn.earn(requireSession(request), request.params.tenantId, request.query),
    );
    app.get(
      '/tenants/:tenantId/positions',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: positionsQuery,
          response: { 200: positionsResponse },
        },
      },
      async (request) => positions.list(requireSession(request), request.params.tenantId, request.query.walletId),
    );
    app.get(
      '/tenants/:tenantId/earn/suggestions',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: yieldSuggestionsQuery,
          response: { 200: yieldSuggestionsResponse },
        },
      },
      async (request) => suggestions.list(requireSession(request), request.params.tenantId, request.query.walletId),
    );
    done();
  };
}
