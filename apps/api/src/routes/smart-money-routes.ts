import {
  discoverQuery,
  discoverResponse,
  followBody,
  followedListResponse,
  followedParams,
  followedWalletView,
  marketResponse,
  movesQuery,
  movesResponse,
  positioningCoinQuery,
  positioningCoinResponse,
  positioningResponse,
  storiesQuery,
  storiesResponse,
  tenantParams,
  traderParams,
  traderResponse,
  updateFollowedBody,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../http/session.ts';
import type { MarketService } from '../smart-money/market-service.ts';
import type { PositioningService } from '../smart-money/positioning-service.ts';
import type { SmartMoneyService } from '../smart-money/smart-money-service.ts';

const ok = z.object({ ok: z.literal(true) });
const TAGS = ['smart-money'];

/**
 * Smart money (ADR 0032, 0033): Discover, followed wallets, their moves and stories, a trader's
 * page, the positioning, the market context (ADR 0034).
 */
export function smartMoneyRoutes(
  smartMoney: SmartMoneyService,
  positioning: PositioningService,
  market: MarketService,
): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/smart-money/discover',
      { schema: { tags: TAGS, params: tenantParams, querystring: discoverQuery, response: { 200: discoverResponse } } },
      async (request) => smartMoney.discover(requireSession(request), request.params.tenantId, request.query),
    );
    app.get(
      '/tenants/:tenantId/smart-money/followed',
      { schema: { tags: TAGS, params: tenantParams, response: { 200: followedListResponse } } },
      async (request) => smartMoney.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      '/tenants/:tenantId/smart-money/followed',
      { schema: { tags: TAGS, params: tenantParams, body: followBody, response: { 200: followedWalletView } } },
      async (request) => smartMoney.follow(requireSession(request), request.params.tenantId, request.body),
    );
    app.patch(
      '/tenants/:tenantId/smart-money/followed/:followedId',
      {
        schema: { tags: TAGS, params: followedParams, body: updateFollowedBody, response: { 200: followedWalletView } },
      },
      async (request) =>
        smartMoney.update(requireSession(request), request.params.tenantId, request.params.followedId, request.body),
    );
    app.delete(
      '/tenants/:tenantId/smart-money/followed/:followedId',
      { schema: { tags: TAGS, params: followedParams, response: { 200: ok } } },
      async (request) => {
        await smartMoney.unfollow(requireSession(request), request.params.tenantId, request.params.followedId);
        return { ok: true as const };
      },
    );
    app.get(
      '/tenants/:tenantId/smart-money/moves',
      { schema: { tags: TAGS, params: tenantParams, querystring: movesQuery, response: { 200: movesResponse } } },
      async (request) => smartMoney.moves(requireSession(request), request.params.tenantId, request.query),
    );
    app.get(
      '/tenants/:tenantId/smart-money/stories',
      { schema: { tags: TAGS, params: tenantParams, querystring: storiesQuery, response: { 200: storiesResponse } } },
      async (request) => smartMoney.stories(requireSession(request), request.params.tenantId, request.query),
    );
    app.get(
      '/tenants/:tenantId/smart-money/positioning',
      { schema: { tags: TAGS, params: tenantParams, response: { 200: positioningResponse } } },
      async (request) => positioning.overview(requireSession(request), request.params.tenantId),
    );
    app.get(
      '/tenants/:tenantId/smart-money/positioning/coin',
      {
        schema: {
          tags: TAGS,
          params: tenantParams,
          querystring: positioningCoinQuery,
          response: { 200: positioningCoinResponse },
        },
      },
      async (request) => positioning.coin(requireSession(request), request.params.tenantId, request.query.coin),
    );
    app.get(
      '/tenants/:tenantId/smart-money/market',
      { schema: { tags: TAGS, params: tenantParams, response: { 200: marketResponse } } },
      async (request) => market.overview(requireSession(request), request.params.tenantId),
    );
    app.get(
      '/tenants/:tenantId/smart-money/traders/:address',
      { schema: { tags: TAGS, params: traderParams, response: { 200: traderResponse } } },
      async (request) => smartMoney.trader(requireSession(request), request.params.tenantId, request.params.address),
    );
    done();
  };
}
