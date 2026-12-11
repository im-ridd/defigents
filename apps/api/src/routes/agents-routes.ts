import {
  activateAgentsBody,
  agentsStatusResponse,
  changeSignerPassphraseBody,
  confirmManagedWalletBody,
  createdManagedWalletResponse,
  createManagedWalletBody,
  exportedManagedWalletResponse,
  importManagedWalletBody,
  managedWalletParams,
  managedWalletsResponse,
  managedWalletView,
  operatorSignerResponse,
  signerPassphraseBody,
  signerUnlockBody,
  tenantParams,
  updateManagedWalletBody,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AgentsService } from '../agents/agents-service.ts';
import type { SignerOperatorService } from '../agents/signer-operator.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });
/** Passphrase attempts per minute and IP, on top of the signer's own limit. */
const PLATFORM_RATE_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/**
 * Agents (ADR 0040) and the signer on the operator page (ADR 0041). Some answers carry a phrase or
 * a key: nothing under these routes may be stored by a browser or a proxy.
 */
export function agentsRoutes(agents: AgentsService, operator: SignerOperatorService): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.addHook('onSend', (_request, reply, payload, next) => {
      reply.header('cache-control', 'no-store');
      next(null, payload);
    });

    const base = '/tenants/:tenantId/agents';
    const wallet = `${base}/wallets/:walletId`;
    const tags = ['agents'];

    app.get(base, { schema: { tags, params: tenantParams, response: { 200: agentsStatusResponse } } }, (request) =>
      agents.status(requireSession(request), request.params.tenantId),
    );
    app.post(
      `${base}/activate`,
      { schema: { tags, params: tenantParams, body: activateAgentsBody, response: { 200: agentsStatusResponse } } },
      (request) => agents.activate(requireSession(request), request.params.tenantId, request.body),
    );
    app.get(
      `${base}/wallets`,
      { schema: { tags, params: tenantParams, response: { 200: managedWalletsResponse } } },
      (request) => agents.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      `${base}/wallets`,
      {
        schema: {
          tags,
          params: tenantParams,
          body: createManagedWalletBody,
          response: { 200: createdManagedWalletResponse },
        },
      },
      (request) => agents.create(requireSession(request), request.params.tenantId, request.body),
    );
    app.post(
      `${base}/wallets/import`,
      { schema: { tags, params: tenantParams, body: importManagedWalletBody, response: { 200: managedWalletView } } },
      (request) => agents.import(requireSession(request), request.params.tenantId, request.body),
    );
    app.post(
      `${wallet}/confirm`,
      {
        schema: {
          tags,
          params: managedWalletParams,
          body: confirmManagedWalletBody,
          response: { 200: managedWalletView },
        },
      },
      (request) =>
        agents.confirm(requireSession(request), request.params.tenantId, request.params.walletId, request.body),
    );
    app.post(
      `${wallet}/export`,
      { schema: { tags, params: managedWalletParams, response: { 200: exportedManagedWalletResponse } } },
      (request) => agents.export(requireSession(request), request.params.tenantId, request.params.walletId),
    );
    app.patch(
      wallet,
      {
        schema: {
          tags,
          params: managedWalletParams,
          body: updateManagedWalletBody,
          response: { 200: managedWalletView },
        },
      },
      (request) =>
        agents.update(requireSession(request), request.params.tenantId, request.params.walletId, request.body),
    );
    app.delete(wallet, { schema: { tags, params: managedWalletParams, response: { 200: ok } } }, async (request) => {
      await agents.discard(requireSession(request), request.params.tenantId, request.params.walletId);
      return { ok: true as const };
    });

    const operatorTags = ['operator'];
    app.get(
      '/operator/signer',
      { schema: { tags: operatorTags, response: { 200: operatorSignerResponse } } },
      (request) => operator.state(requireSession(request)),
    );
    app.post(
      '/operator/signer/initialize',
      {
        config: PLATFORM_RATE_LIMIT,
        schema: { tags: operatorTags, body: signerPassphraseBody, response: { 200: operatorSignerResponse } },
      },
      (request) => operator.initialize(requireSession(request), request.body.passphrase),
    );
    app.post(
      '/operator/signer/unlock',
      {
        config: PLATFORM_RATE_LIMIT,
        schema: { tags: operatorTags, body: signerUnlockBody, response: { 200: operatorSignerResponse } },
      },
      (request) => operator.unlock(requireSession(request), request.body.passphrase),
    );
    app.post(
      '/operator/signer/lock',
      { schema: { tags: operatorTags, response: { 200: operatorSignerResponse } } },
      (request) => operator.lock(requireSession(request)),
    );
    app.post(
      '/operator/signer/passphrase',
      {
        config: PLATFORM_RATE_LIMIT,
        schema: { tags: operatorTags, body: changeSignerPassphraseBody, response: { 200: operatorSignerResponse } },
      },
      (request) => operator.changePassphrase(requireSession(request), request.body),
    );
    done();
  };
}
