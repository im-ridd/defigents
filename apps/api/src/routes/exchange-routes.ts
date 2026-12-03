import {
  addExchangeAccountBody,
  exchangeAccountParams,
  exchangeAccountsResponse,
  exchangeAccountView,
  tenantParams,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { ExchangeAccountsService } from '../exchanges/exchange-accounts.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

/** Exchange accounts, read-only API keys (Fase 8a, ADR 0027). */
export function exchangeRoutes(accounts: ExchangeAccountsService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/exchange-accounts',
      { schema: { tags: ['exchanges'], params: tenantParams, response: { 200: exchangeAccountsResponse } } },
      async (request) => accounts.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      '/tenants/:tenantId/exchange-accounts',
      {
        schema: {
          tags: ['exchanges'],
          params: tenantParams,
          body: addExchangeAccountBody,
          response: { 200: exchangeAccountView },
        },
      },
      async (request) => accounts.add(requireSession(request), request.params.tenantId, request.body),
    );
    app.delete(
      '/tenants/:tenantId/exchange-accounts/:accountId',
      { schema: { tags: ['exchanges'], params: exchangeAccountParams, response: { 200: ok } } },
      async (request) => {
        await accounts.remove(requireSession(request), request.params.tenantId, request.params.accountId);
        return { ok: true as const };
      },
    );
    done();
  };
}
