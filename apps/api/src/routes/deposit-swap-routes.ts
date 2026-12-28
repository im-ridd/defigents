import {
  depositSwapAddressBody,
  depositSwapAddressResponse,
  depositSwapCoinsResponse,
  depositSwapQuoteBody,
  depositSwapQuoteResponse,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { DepositSwapService } from '../deposit-swaps/deposit-swap-service.ts';
import { requireSession } from '../http/session.ts';

/** The Swap page (ADR 0056): quotes only. An address travels in a body, never in a URL, which is logged. */
export function depositSwapRoutes(swaps: DepositSwapService): FastifyPluginCallbackZod {
  const tags = ['deposit-swaps'];
  return (app, _options, done) => {
    app.get('/deposit-swaps/coins', { schema: { tags, response: { 200: depositSwapCoinsResponse } } }, (request) =>
      swaps.coins(requireSession(request)),
    );
    app.post(
      '/deposit-swaps/quote',
      { schema: { tags, body: depositSwapQuoteBody, response: { 200: depositSwapQuoteResponse } } },
      (request) => swaps.quote(requireSession(request), request.body),
    );
    app.post(
      '/deposit-swaps/address',
      { schema: { tags, body: depositSwapAddressBody, response: { 200: depositSwapAddressResponse } } },
      (request) => swaps.checkAddress(requireSession(request), request.body),
    );
    done();
  };
}
