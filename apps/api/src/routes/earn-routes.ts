import {
  earnQuery,
  earnResponse,
  exploreQuery,
  exploreResponse,
  positionsQuery,
  positionsResponse,
  protocolParams,
  protocolPreferencesResponse,
  setProtocolPreferenceBody,
  tenantParams,
  yieldSuggestionsQuery,
  yieldSuggestionsResponse,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../http/session.ts';
import type { EarnService } from '../portfolio/earn-service.ts';
import type { YieldSuggestionsService } from '../portfolio/yield-suggestions-service.ts';
import type { PositionsService } from '../portfolio/positions-service.ts';
import { walletScope } from '../portfolio/wallet-scope.ts';

const ok = z.object({ ok: z.literal(true) });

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
      async (request) =>
        earn.earn(requireSession(request), request.params.tenantId, {
          range: request.query.range,
          scope: walletScope(request.query),
        }),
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
      async (request) => positions.list(requireSession(request), request.params.tenantId, walletScope(request.query)),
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
      async (request) => suggestions.list(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );
    // The best pools for a kind of coin, held or not (block 3e-4).
    app.get(
      '/tenants/:tenantId/earn/explore',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: exploreQuery,
          response: { 200: exploreResponse },
        },
      },
      async (request) => suggestions.explore(requireSession(request), request.params.tenantId, request.query),
    );
    // Protocols the workspace trusts or hides in the ideas (ADR 0020).
    app.get(
      '/tenants/:tenantId/earn/protocol-preferences',
      { schema: { tags: ['portfolio'], params: tenantParams, response: { 200: protocolPreferencesResponse } } },
      async (request) => suggestions.preferences(requireSession(request), request.params.tenantId),
    );
    app.put(
      '/tenants/:tenantId/earn/protocol-preferences/:protocol',
      {
        schema: { tags: ['portfolio'], params: protocolParams, body: setProtocolPreferenceBody, response: { 200: ok } },
      },
      async (request) => {
        const { tenantId, protocol } = request.params;
        await suggestions.setPreference(requireSession(request), tenantId, protocol, request.body.choice);
        return { ok: true as const };
      },
    );
    app.delete(
      '/tenants/:tenantId/earn/protocol-preferences/:protocol',
      { schema: { tags: ['portfolio'], params: protocolParams, response: { 200: ok } } },
      async (request) => {
        const { tenantId, protocol } = request.params;
        await suggestions.removePreference(requireSession(request), tenantId, protocol);
        return { ok: true as const };
      },
    );
    done();
  };
}
