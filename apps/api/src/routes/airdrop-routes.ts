import {
  airdropCardBody,
  airdropCardResponse,
  airdropParams,
  airdropProjectParams,
  airdropSavedResponse,
  airdropsResponse,
  airdropTrackingBody,
  airdropUpdateBody,
  airdropUpdateParams,
  tenantParams,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AirdropService } from '../airdrops/airdrop-service.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });
const tags = ['airdrops'];

/** Airdrops (Fase 2, ADR 0037): the shared catalog, each workspace's tracking, the curation. */
export function airdropRoutes(airdrops: AirdropService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/airdrops',
      { schema: { tags, params: tenantParams, response: { 200: airdropsResponse } } },
      async (request) => airdrops.list(requireSession(request), request.params.tenantId),
    );
    app.get(
      '/tenants/:tenantId/airdrops/:projectId',
      { schema: { tags, params: airdropParams, response: { 200: airdropCardResponse } } },
      async (request) => airdrops.card(requireSession(request), request.params.tenantId, request.params.projectId),
    );
    app.put(
      '/tenants/:tenantId/airdrops/:projectId/tracking',
      { schema: { tags, params: airdropParams, body: airdropTrackingBody, response: { 200: ok } } },
      async (request) => {
        const { tenantId, projectId } = request.params;
        await airdrops.track(requireSession(request), tenantId, projectId, request.body);
        return { ok: true as const };
      },
    );
    app.delete(
      '/tenants/:tenantId/airdrops/:projectId/tracking',
      { schema: { tags, params: airdropParams, response: { 200: ok } } },
      async (request) => {
        await airdrops.untrack(requireSession(request), request.params.tenantId, request.params.projectId);
        return { ok: true as const };
      },
    );

    // Curation: the platform's own account only; anyone else finds nothing.
    app.post(
      '/operator/airdrops',
      { schema: { tags, body: airdropCardBody, response: { 200: airdropSavedResponse } } },
      async (request) => airdrops.createCard(requireSession(request), request.body),
    );
    app.put(
      '/operator/airdrops/:projectId',
      {
        schema: { tags, params: airdropProjectParams, body: airdropCardBody, response: { 200: airdropSavedResponse } },
      },
      async (request) => airdrops.updateCard(requireSession(request), request.params.projectId, request.body),
    );
    app.delete(
      '/operator/airdrops/:projectId',
      { schema: { tags, params: airdropProjectParams, response: { 200: ok } } },
      async (request) => {
        await airdrops.deleteCard(requireSession(request), request.params.projectId);
        return { ok: true as const };
      },
    );
    app.post(
      '/operator/airdrops/:projectId/updates',
      {
        schema: {
          tags,
          params: airdropProjectParams,
          body: airdropUpdateBody,
          response: { 200: airdropSavedResponse },
        },
      },
      async (request) => airdrops.addUpdate(requireSession(request), request.params.projectId, request.body),
    );
    app.delete(
      '/operator/airdrops/:projectId/updates/:updateId',
      { schema: { tags, params: airdropUpdateParams, response: { 200: ok } } },
      async (request) => {
        const { projectId, updateId } = request.params;
        await airdrops.deleteUpdate(requireSession(request), projectId, updateId);
        return { ok: true as const };
      },
    );
    done();
  };
}
