import {
  closePositionBody,
  flattenResponse,
  liquidationGuardBody,
  liquidationGuardResponse,
  moveOrderBody,
  placedOrderResponse,
  placeOrderBody,
  protectPositionBody,
  tradeHistoryResponse,
  tradeOrderParams,
  tradeOrdersResponse,
  venueCandlesQuery,
  venueCandlesResponse,
  venueMarketsResponse,
  venueWalletParams,
} from '@defigents/api-contract';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { TradingService } from '../agents/trading.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

/**
 * Manual trading on a venue (Agents 3-6b, 3-7a, 3-7b, ADR 0049): the API writes orders, flattens and the
 * guard's thresholds; the engine carries them out. The history of closed positions is read (3-10e).
 */
export function registerTradingRoutes(
  app: FastifyInstance,
  trading: TradingService,
  venue: string,
  tags: string[],
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    `${venue}/markets`,
    { schema: { tags, params: venueWalletParams, response: { 200: venueMarketsResponse } } },
    (request) => trading.markets(requireSession(request), request.params),
  );
  typed.get(
    `${venue}/candles`,
    {
      schema: {
        tags,
        params: venueWalletParams,
        querystring: venueCandlesQuery,
        response: { 200: venueCandlesResponse },
      },
    },
    (request) => trading.candles(requireSession(request), request.params, request.query),
  );
  typed.get(
    `${venue}/orders`,
    { schema: { tags, params: venueWalletParams, response: { 200: tradeOrdersResponse } } },
    (request) => trading.orders(requireSession(request), request.params),
  );
  typed.get(
    `${venue}/history`,
    { schema: { tags, params: venueWalletParams, response: { 200: tradeHistoryResponse } } },
    (request) => trading.history(requireSession(request), request.params),
  );
  typed.post(
    `${venue}/orders`,
    { schema: { tags, params: venueWalletParams, body: placeOrderBody, response: { 201: placedOrderResponse } } },
    async (request, reply) => {
      const placed = await trading.place(requireSession(request), request.params, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${venue}/positions/close`,
    {
      schema: { tags, params: venueWalletParams, body: closePositionBody, response: { 201: placedOrderResponse } },
    },
    async (request, reply) => {
      const placed = await trading.close(requireSession(request), request.params, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${venue}/positions/protect`,
    {
      schema: { tags, params: venueWalletParams, body: protectPositionBody, response: { 201: placedOrderResponse } },
    },
    async (request, reply) => {
      const placed = await trading.protect(requireSession(request), request.params, request.body);
      return reply.code(201).send(placed);
    },
  );
  typed.post(
    `${venue}/orders/:orderId/move`,
    { schema: { tags, params: tradeOrderParams, body: moveOrderBody, response: { 201: placedOrderResponse } } },
    async (request, reply) => {
      const { orderId, ...at } = request.params;
      return reply.code(201).send(await trading.move(requireSession(request), at, orderId, request.body));
    },
  );
  typed.post(
    `${venue}/orders/:orderId/cancel`,
    { schema: { tags, params: tradeOrderParams, response: { 200: ok } } },
    async (request) => {
      const { orderId, ...at } = request.params;
      await trading.cancel(requireSession(request), at, orderId);
      return { ok: true as const };
    },
  );
  typed.post(
    `${venue}/flatten`,
    { schema: { tags, params: venueWalletParams, response: { 201: flattenResponse } } },
    async (request, reply) => {
      return reply.code(201).send(await trading.flatten(requireSession(request), request.params));
    },
  );
  typed.get(
    `${venue}/guard`,
    { schema: { tags, params: venueWalletParams, response: { 200: liquidationGuardResponse } } },
    (request) => trading.guard(requireSession(request), request.params),
  );
  typed.put(
    `${venue}/guard`,
    {
      schema: {
        tags,
        params: venueWalletParams,
        body: liquidationGuardBody,
        response: { 200: liquidationGuardResponse },
      },
    },
    (request) => trading.setGuard(requireSession(request), request.params, request.body),
  );
}
