import {
  refreshBody,
  refreshResponse,
  activityCoinsQuery,
  activityCoinsResponse,
  activityNetworksQuery,
  activityNetworksResponse,
  activityQuery,
  activityResponse,
  addWalletBody,
  detectWalletBody,
  detectWalletResponse,
  historyQuery,
  historyResponse,
  priceHistoryQuery,
  priceHistoryResponse,
  portfolioQuery,
  portfolioResponse,
  tenantParams,
  updateWalletBody,
  walletListResponse,
  walletParams,
  walletSummary,
  type WalletSummary,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../http/session.ts';
import type { ActivityService } from '../portfolio/activity-service.ts';
import type { PortfolioService } from '../portfolio/portfolio-service.ts';
import type { WalletRow } from '../portfolio/wallet-repository.ts';
import { walletScope } from '../portfolio/wallet-scope.ts';

const ok = z.object({ ok: z.literal(true) });

function toSummary(row: WalletRow): WalletSummary {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    chainsCheckedAt: row.chainsCheckedAt?.toISOString() ?? null,
    lastSnapshotAt: row.lastSnapshotAt?.toISOString() ?? null,
  };
}

/** Wallets of a workspace, its portfolio views (block 1c) and its transaction history (Fase 4). */
export function portfolioRoutes(portfolio: PortfolioService, activity: ActivityService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/tenants/:tenantId/activity',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: activityQuery,
          response: { 200: activityResponse },
        },
      },
      async (request) =>
        activity.list(requireSession(request), request.params.tenantId, {
          ...request.query,
          scope: walletScope(request.query),
        }),
    );

    app.get(
      '/tenants/:tenantId/activity/networks',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: activityNetworksQuery,
          response: { 200: activityNetworksResponse },
        },
      },
      async (request) =>
        activity.networks(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );

    app.get(
      '/tenants/:tenantId/activity/coins',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: activityCoinsQuery,
          response: { 200: activityCoinsResponse },
        },
      },
      async (request) => activity.coins(requireSession(request), request.params.tenantId, walletScope(request.query)),
    );

    app.get(
      '/tenants/:tenantId/wallets',
      { schema: { tags: ['wallets'], params: tenantParams, response: { 200: walletListResponse } } },
      async (request) => ({
        wallets: (await portfolio.listWallets(requireSession(request), request.params.tenantId)).map(toSummary),
      }),
    );

    app.post(
      '/tenants/:tenantId/wallets/detect',
      {
        schema: {
          tags: ['wallets'],
          params: tenantParams,
          body: detectWalletBody,
          response: { 200: detectWalletResponse },
        },
      },
      async (request) => portfolio.detect(requireSession(request), request.params.tenantId, request.body.address),
    );

    app.post(
      '/tenants/:tenantId/wallets',
      { schema: { tags: ['wallets'], params: tenantParams, body: addWalletBody, response: { 201: walletSummary } } },
      async (request, reply) => {
        const wallet = await portfolio.addWallet(requireSession(request), request.params.tenantId, request.body);
        return reply.code(201).send(toSummary(wallet));
      },
    );

    app.patch(
      '/tenants/:tenantId/wallets/:walletId',
      {
        schema: { tags: ['wallets'], params: walletParams, body: updateWalletBody, response: { 200: walletSummary } },
      },
      async (request) => {
        const { tenantId, walletId } = request.params;
        return toSummary(await portfolio.updateWallet(requireSession(request), tenantId, walletId, request.body));
      },
    );

    app.post(
      '/tenants/:tenantId/refresh',
      { schema: { tags: ['portfolio'], params: tenantParams, body: refreshBody, response: { 200: refreshResponse } } },
      async (request) => portfolio.refresh(requireSession(request), request.params.tenantId, request.body.walletId),
    );

    app.delete(
      '/tenants/:tenantId/wallets/:walletId',
      { schema: { tags: ['wallets'], params: walletParams, response: { 200: ok } } },
      async (request) => {
        const { tenantId, walletId } = request.params;
        await portfolio.removeWallet(requireSession(request), tenantId, walletId);
        return { ok: true as const };
      },
    );

    app.get(
      '/tenants/:tenantId/portfolio',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: portfolioQuery,
          response: { 200: portfolioResponse },
        },
      },
      async (request) =>
        portfolio.portfolio(requireSession(request), request.params.tenantId, {
          scope: walletScope(request.query),
          includeHidden: request.query.includeHidden,
        }),
    );

    app.get(
      '/tenants/:tenantId/portfolio/history',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: historyQuery,
          response: { 200: historyResponse },
        },
      },
      async (request) =>
        portfolio.history(requireSession(request), request.params.tenantId, {
          range: request.query.range,
          scope: walletScope(request.query),
        }),
    );

    app.get(
      '/tenants/:tenantId/prices/history',
      {
        schema: {
          tags: ['portfolio'],
          params: tenantParams,
          querystring: priceHistoryQuery,
          response: { 200: priceHistoryResponse },
        },
      },
      async (request) => portfolio.priceHistory(requireSession(request), request.params.tenantId, request.query),
    );

    done();
  };
}
