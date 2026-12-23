import {
  botChartResponse,
  botDetailResponse,
  botParams,
  botsResponse,
  botView,
  startBotBody,
  stopBotBody,
  strategyCatalogResponse,
  tenantParams,
} from '@defigents/api-contract';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { BotService } from '../agents/bots.ts';
import { requireSession } from '../http/session.ts';

/** Bots of a workspace (Agents 4-6, 4-7): started, paused, resumed and stopped by the API, run by the engine. */
export function registerBotRoutes(app: FastifyInstance, bots: BotService, base: string, tags: string[]): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(`${base}/bots`, { schema: { tags, params: tenantParams, response: { 200: botsResponse } } }, (request) =>
    bots.overview(requireSession(request), request.params.tenantId),
  );
  typed.get(
    `${base}/strategies`,
    { schema: { tags, params: tenantParams, response: { 200: strategyCatalogResponse } } },
    (request) => bots.strategies(requireSession(request), request.params.tenantId),
  );
  typed.post(
    `${base}/bots`,
    { schema: { tags, params: tenantParams, body: startBotBody, response: { 200: botView } } },
    (request) => bots.start(requireSession(request), request.params.tenantId, request.body),
  );
  typed.get(
    `${base}/bots/:botId`,
    { schema: { tags, params: botParams, response: { 200: botDetailResponse } } },
    (request) => bots.detail(requireSession(request), request.params.tenantId, request.params.botId),
  );
  typed.get(
    `${base}/bots/:botId/chart`,
    { schema: { tags, params: botParams, response: { 200: botChartResponse } } },
    (request) => bots.chart(requireSession(request), request.params.tenantId, request.params.botId),
  );
  typed.post(
    `${base}/bots/:botId/stop`,
    { schema: { tags, params: botParams, body: stopBotBody.optional(), response: { 200: botView } } },
    (request) => bots.stop(requireSession(request), request.params.tenantId, request.params.botId, request.body),
  );
  typed.post(
    `${base}/bots/:botId/pause`,
    { schema: { tags, params: botParams, response: { 200: botView } } },
    (request) => bots.pause(requireSession(request), request.params.tenantId, request.params.botId),
  );
  typed.post(
    `${base}/bots/:botId/resume`,
    { schema: { tags, params: botParams, response: { 200: botView } } },
    (request) => bots.resume(requireSession(request), request.params.tenantId, request.params.botId),
  );
  typed.post(
    `${base}/bots/:botId/renew`,
    { schema: { tags, params: botParams, response: { 200: botView } } },
    (request) => bots.renew(requireSession(request), request.params.tenantId, request.params.botId),
  );
}
