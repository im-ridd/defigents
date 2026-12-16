import {
  managedWalletParams,
  placeSwapBody,
  placeSwapOrderBody,
  swapOrderParams,
  swapOrderResponse,
  swapOrdersResponse,
  swapQuoteBody,
  swapQuoteResponse,
  swapTokensResponse,
  tenantParams,
} from '@defigents/api-contract';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { SwapService } from '../agents/swaps.ts';
import { requireSession } from '../http/session.ts';

/** Swaps of managed wallets (Agents 3-8b): the API quotes and writes them; the engine carries them out. */
export function registerSwapRoutes(
  app: FastifyInstance,
  swaps: SwapService,
  paths: { readonly base: string; readonly wallet: string },
  tags: string[],
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const { base, wallet } = paths;
  typed.get(
    `${base}/swaps/tokens`,
    { schema: { tags, params: tenantParams, response: { 200: swapTokensResponse } } },
    (request) => swaps.tokens(requireSession(request), request.params.tenantId),
  );
  typed.post(
    `${wallet}/swaps/quote`,
    { schema: { tags, params: managedWalletParams, body: swapQuoteBody, response: { 200: swapQuoteResponse } } },
    (request) => swaps.quote(requireSession(request), request.params.tenantId, request.params.walletId, request.body),
  );
  typed.get(
    `${wallet}/swaps`,
    { schema: { tags, params: managedWalletParams, response: { 200: swapOrdersResponse } } },
    (request) => swaps.list(requireSession(request), request.params.tenantId, request.params.walletId),
  );
  typed.post(
    `${wallet}/swaps`,
    { schema: { tags, params: managedWalletParams, body: placeSwapBody, response: { 201: swapOrderResponse } } },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      const placed = await swaps.place(requireSession(request), tenantId, walletId, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${wallet}/swaps/orders`,
    { schema: { tags, params: managedWalletParams, body: placeSwapOrderBody, response: { 201: swapOrderResponse } } },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      const placed = await swaps.placeOrder(requireSession(request), tenantId, walletId, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${wallet}/swaps/:swapId/cancel`,
    { schema: { tags, params: swapOrderParams, response: { 200: swapOrderResponse } } },
    (request) => {
      const { tenantId, walletId, swapId } = request.params;
      return swaps.cancel(requireSession(request), tenantId, walletId, swapId);
    },
  );
}
