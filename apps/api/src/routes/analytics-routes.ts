import { analyticsQuery, compositionResponse, feesResponse, pnlResponse, tenantParams } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { requireSession } from '../http/session.ts';
import type { AnalyticsService } from '../portfolio/analytics-service.ts';
import { walletScope } from '../portfolio/wallet-scope.ts';

/** Analytics of the coins (Fase 4b): how the portfolio is made, profit and loss, network fees. */
export function analyticsRoutes(analytics: AnalyticsService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/analytics/composition',
      {
        schema: {
          tags: ['analytics'],
          params: tenantParams,
          querystring: analyticsQuery,
          response: { 200: compositionResponse },
        },
      },
      async (request) =>
        analytics.composition(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );
    app.get(
      '/tenants/:tenantId/analytics/pnl',
      {
        schema: {
          tags: ['analytics'],
          params: tenantParams,
          querystring: analyticsQuery,
          response: { 200: pnlResponse },
        },
      },
      async (request) => analytics.pnl(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );
    app.get(
      '/tenants/:tenantId/analytics/fees',
      {
        schema: {
          tags: ['analytics'],
          params: tenantParams,
          querystring: analyticsQuery,
          response: { 200: feesResponse },
        },
      },
      async (request) => analytics.fees(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );
    done();
  };
}
