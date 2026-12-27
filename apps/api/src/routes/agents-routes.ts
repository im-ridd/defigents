import {
  activateAgentsBody,
  addWithdrawalAddressBody,
  agentOperationsResponse,
  agentOperationView,
  agentsStatusResponse,
  changeSignerPassphraseBody,
  confirmManagedWalletBody,
  createdManagedWalletResponse,
  createManagedWalletBody,
  exportedManagedWalletResponse,
  flattenAllResponse,
  importManagedWalletBody,
  lookAtWalletBody,
  managedWalletParams,
  managedWalletsResponse,
  managedWalletView,
  operatorSignerResponse,
  signerPassphraseBody,
  signerUnlockBody,
  spotVenueWalletParams,
  tenantParams,
  transferBody,
  transferQuoteResponse,
  updateManagedWalletBody,
  venueAccountResponse,
  venueClassTransferBody,
  venueWalletParams,
  venueAmountBody,
  walletLookResponse,
  withdrawalAddressesResponse,
  withdrawalAddressParams,
  withdrawalAddressView,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AddressBookService } from '../agents/address-book.ts';
import type { AgentsService } from '../agents/agents-service.ts';
import type { ArchAccountService } from '../agents/arch-accounts.ts';
import type { BotService } from '../agents/bots.ts';
import type { LiveWalletService } from '../agents/live-wallets.ts';
import type { SignerOperatorService } from '../agents/signer-operator.ts';
import type { SwapService } from '../agents/swaps.ts';
import type { TradingService } from '../agents/trading.ts';
import type { TransferService } from '../agents/transfers.ts';
import type { VenueAccountService } from '../agents/venue-accounts.ts';
import { requireSession } from '../http/session.ts';
import { registerArchRoutes } from './arch-routes.ts';
import { registerBotRoutes } from './bot-routes.ts';
import { registerSwapRoutes } from './swap-routes.ts';
import { registerTradingRoutes } from './trading-routes.ts';

const ok = z.object({ ok: z.literal(true) });
/** Passphrase attempts per minute and IP, on top of the signer's own limit. */
const PLATFORM_RATE_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/**
 * Agents (ADR 0040) and the signer on the operator page (ADR 0041). Some answers carry a phrase or
 * a key: nothing under these routes may be stored by a browser or a proxy.
 */
export interface AgentsRouteServices {
  readonly agents: AgentsService;
  readonly addressBook: AddressBookService;
  readonly operator: SignerOperatorService;
  readonly transfers: TransferService;
  readonly venueAccounts: VenueAccountService;
  readonly arch: ArchAccountService;
  readonly trading: TradingService;
  readonly swaps: SwapService;
  readonly bots: BotService;
  readonly liveWallets: LiveWalletService;
}

export function agentsRoutes(services: AgentsRouteServices): FastifyPluginCallbackZod {
  const { agents, addressBook, operator, transfers, venueAccounts, arch, trading, swaps, bots, liveWallets } = services;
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
    // The wallet in view, asked every few seconds while its page is open (ADR 0052).
    app.post(
      `${wallet}/live`,
      {
        schema: {
          tags,
          params: managedWalletParams,
          body: lookAtWalletBody,
          response: { 200: walletLookResponse },
        },
      },
      (request) =>
        liveWallets.look(requireSession(request), request.params.tenantId, request.params.walletId, request.body.full),
    );
    app.delete(wallet, { schema: { tags, params: managedWalletParams, response: { 200: ok } } }, async (request) => {
      await agents.remove(requireSession(request), request.params.tenantId, request.params.walletId);
      return { ok: true as const };
    });

    // Pauses (kill switch, ADR 0039, 0041): pausing needs no passkey, resuming does.
    for (const [action, paused] of [
      ['pause', true],
      ['resume', false],
    ] as const) {
      app.post(
        `${base}/${action}`,
        { schema: { tags, params: tenantParams, response: { 200: agentsStatusResponse } } },
        (request) => agents.setAllPaused(requireSession(request), request.params.tenantId, paused),
      );
      app.post(
        `${wallet}/${action}`,
        { schema: { tags, params: managedWalletParams, response: { 200: managedWalletView } } },
        (request) =>
          agents.setWalletPaused(requireSession(request), request.params.tenantId, request.params.walletId, paused),
      );
    }

    // Flatten all (Agents 3-7b): pauses Agents and closes everything. No passkey: it lowers the risk.
    app.post(
      `${base}/flatten`,
      { schema: { tags, params: tenantParams, response: { 200: flattenAllResponse } } },
      (request) => trading.flattenAll(requireSession(request), request.params.tenantId),
    );

    // The address book of withdrawals (Agents 2).
    app.get(
      `${base}/addresses`,
      { schema: { tags, params: tenantParams, response: { 200: withdrawalAddressesResponse } } },
      (request) => addressBook.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      `${base}/addresses`,
      {
        schema: {
          tags,
          params: tenantParams,
          body: addWithdrawalAddressBody,
          response: { 201: withdrawalAddressView },
        },
      },
      async (request, reply) => {
        const added = await addressBook.add(requireSession(request), request.params.tenantId, request.body);
        return reply.code(201).send(added);
      },
    );
    app.delete(
      `${base}/addresses/:addressId`,
      { schema: { tags, params: withdrawalAddressParams, response: { 200: ok } } },
      async (request) => {
        await addressBook.remove(requireSession(request), request.params.tenantId, request.params.addressId);
        return { ok: true as const };
      },
    );

    // Transfers of managed wallets and the operations log (Agents 2).
    app.post(
      `${wallet}/transfers/quote`,
      { schema: { tags, params: managedWalletParams, body: transferBody, response: { 200: transferQuoteResponse } } },
      (request) =>
        transfers.quote(requireSession(request), request.params.tenantId, request.params.walletId, request.body),
    );
    app.post(
      `${wallet}/transfers`,
      { schema: { tags, params: managedWalletParams, body: transferBody, response: { 201: agentOperationView } } },
      async (request, reply) => {
        const { tenantId, walletId } = request.params;
        const operation = await transfers.send(requireSession(request), tenantId, walletId, request.body);
        return reply.code(201).send(operation);
      },
    );
    // The wallet's account on a venue (Agents 3-5, ADR 0049).
    const venue = `${wallet}/venues/:venue`;
    app.get(
      venue,
      { schema: { tags, params: venueWalletParams, response: { 200: venueAccountResponse } } },
      (request) => venueAccounts.account(requireSession(request), request.params),
    );
    app.post(
      `${venue}/trading`,
      { schema: { tags, params: venueWalletParams, response: { 200: ok } } },
      async (request) => {
        await venueAccounts.enableTrading(requireSession(request), request.params);
        return { ok: true as const };
      },
    );
    app.delete(
      `${venue}/trading`,
      { schema: { tags, params: venueWalletParams, response: { 200: ok } } },
      async (request) => {
        await venueAccounts.disableTrading(requireSession(request), request.params);
        return { ok: true as const };
      },
    );
    app.post(
      `${venue}/withdrawals`,
      { schema: { tags, params: venueWalletParams, body: venueAmountBody, response: { 201: agentOperationView } } },
      async (request, reply) => {
        const operation = await venueAccounts.withdraw(requireSession(request), request.params, request.body.amount);
        return reply.code(201).send(operation);
      },
    );
    app.post(
      `${venue}/class-transfers`,
      { schema: { tags, params: spotVenueWalletParams, body: venueClassTransferBody, response: { 200: ok } } },
      async (request) => {
        await venueAccounts.classTransfer(requireSession(request), request.params, request.body);
        return { ok: true as const };
      },
    );
    app.post(
      `${venue}/deposits`,
      { schema: { tags, params: venueWalletParams, body: venueAmountBody, response: { 201: agentOperationView } } },
      async (request, reply) => {
        const operation = await transfers.deposit(requireSession(request), request.params, request.body.amount);
        return reply.code(201).send(operation);
      },
    );
    registerArchRoutes(app, arch, wallet, tags);
    registerTradingRoutes(app, trading, venue, tags);
    registerBotRoutes(app, bots, base, tags);
    registerSwapRoutes(app, swaps, { base, wallet }, tags);
    app.get(
      `${base}/operations`,
      { schema: { tags, params: tenantParams, response: { 200: agentOperationsResponse } } },
      (request) => transfers.list(requireSession(request), request.params.tenantId),
    );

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
