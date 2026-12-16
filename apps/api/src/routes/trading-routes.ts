import {
  closePositionBody,
  flattenResponse,
  liquidationGuardBody,
  liquidationGuardResponse,
  managedWalletParams,
  placedOrderResponse,
  placeOrderBody,
  protectPositionBody,
  tradeHistoryResponse,
  tradeOrderParams,
  tradeOrdersResponse,
  venueCandlesQuery,
  venueCandlesResponse,
  venueMarketsResponse,
} from '@defigents/api-contract';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { TradingService } from '../agents/trading.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

/**
 * Manual trading on Hyperliquid (Agents 3-6b, 3-7a, 3-7b): the API writes orders, flattens and the
 * guard's thresholds; the engine carries them out. The history of closed positions is read (3-10e).
 */
export function registerTradingRoutes(
  app: FastifyInstance,
  trading: TradingService,
  hyperliquid: string,
  tags: string[],
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    `${hyperliquid}/markets`,
    { schema: { tags, params: managedWalletParams, response: { 200: venueMarketsResponse } } },
    (request) => trading.markets(requireSession(request), request.params.tenantId, request.params.walletId),
  );
  typed.get(
    `${hyperliquid}/candles`,
    {
      schema: {
        tags,
        params: managedWalletParams,
        querystring: venueCandlesQuery,
        response: { 200: venueCandlesResponse },
      },
    },
    (request) =>
      trading.candles(requireSession(request), request.params.tenantId, request.params.walletId, request.query),
  );
  typed.get(
    `${hyperliquid}/orders`,
    { schema: { tags, params: managedWalletParams, response: { 200: tradeOrdersResponse } } },
    (request) => trading.orders(requireSession(request), request.params.tenantId, request.params.walletId),
  );
  typed.get(
    `${hyperliquid}/history`,
    { schema: { tags, params: managedWalletParams, response: { 200: tradeHistoryResponse } } },
    (request) => trading.history(requireSession(request), request.params.tenantId, request.params.walletId),
  );
  typed.post(
    `${hyperliquid}/orders`,
    { schema: { tags, params: managedWalletParams, body: placeOrderBody, response: { 201: placedOrderResponse } } },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      const placed = await trading.place(requireSession(request), tenantId, walletId, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${hyperliquid}/positions/close`,
    {
      schema: { tags, params: managedWalletParams, body: closePositionBody, response: { 201: placedOrderResponse } },
    },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      const placed = await trading.close(requireSession(request), tenantId, walletId, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${hyperliquid}/positions/protect`,
    {
      schema: { tags, params: managedWalletParams, body: protectPositionBody, response: { 201: placedOrderResponse } },
    },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      const placed = await trading.protect(requireSession(request), tenantId, walletId, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${hyperliquid}/orders/:orderId/cancel`,
    { schema: { tags, params: tradeOrderParams, response: { 200: ok } } },
    async (request) => {
      const { tenantId, walletId, orderId } = request.params;
      await trading.cancel(requireSession(request), tenantId, walletId, orderId);
      return { ok: true as const };
    },
  );
  typed.post(
    `${hyperliquid}/flatten`,
    { schema: { tags, params: managedWalletParams, response: { 201: flattenResponse } } },
    async (request, reply) => {
      const { tenantId, walletId } = request.params;
      return reply.code(201).send(await trading.flatten(requireSession(request), tenantId, walletId));
    },
  );
  typed.get(
    `${hyperliquid}/guard`,
    { schema: { tags, params: managedWalletParams, response: { 200: liquidationGuardResponse } } },
    (request) => trading.guard(requireSession(request), request.params.tenantId, request.params.walletId),
  );
  typed.put(
    `${hyperliquid}/guard`,
    {
      schema: {
        tags,
        params: managedWalletParams,
        body: liquidationGuardBody,
        response: { 200: liquidationGuardResponse },
      },
    },
    (request) =>
      trading.setGuard(requireSession(request), request.params.tenantId, request.params.walletId, request.body),
  );
}
