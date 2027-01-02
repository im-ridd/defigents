import {
  depositSwapAddressBody,
  depositSwapAddressResponse,
  depositSwapCoinsResponse,
  depositSwapCoinView,
  depositSwapQuoteBody,
  depositSwapQuoteResponse,
  depositSwapsResponse,
  depositSwapView,
  confirmOwnSwapPhraseBody,
  keepSwapTokenBody,
  openDepositSwapBody,
  ownSwapCostsResponse,
  ownSwapPauseBody,
  ownSwapPhraseResponse,
  ownSwapsResponse,
  refillGasBody,
  swapFeeAccountBody,
  swapFeeBody,
  swapFeeResponse,
  swapFeesHeldResponse,
  swapProviderBody,
  swapProviderParams,
  swapProvidersResponse,
  swapTokenSearchBody,
  swapTokenSearchResponse,
  tenantParams,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { DepositSwapService } from '../deposit-swaps/deposit-swap-service.ts';
import type { OwnSwapsService } from '../deposit-swaps/own-swaps.ts';
import { requireSession } from '../http/session.ts';

/** Each of these asks the services, whose limits are one for everybody: far more than a person does, per address. */
const ASKING = { rateLimit: { max: 60, timeWindow: '1 minute' } };

/** The Swap page (ADR 0056). An address travels in a body, never in a URL, which is logged. */
export function depositSwapRoutes(swaps: DepositSwapService, own: OwnSwapsService): FastifyPluginCallbackZod {
  const tags = ['deposit-swaps'];
  return (app, _options, done) => {
    app.get('/deposit-swaps/coins', { schema: { tags, response: { 200: depositSwapCoinsResponse } } }, (request) => {
      requireSession(request);
      return swaps.coins();
    });
    app.post(
      '/deposit-swaps/coins',
      { config: ASKING, schema: { tags, body: keepSwapTokenBody, response: { 200: depositSwapCoinView } } },
      (request) => {
        requireSession(request);
        return swaps.keepToken(request.body.asset);
      },
    );
    app.post(
      '/deposit-swaps/coins/search',
      { config: ASKING, schema: { tags, body: swapTokenSearchBody, response: { 200: swapTokenSearchResponse } } },
      (request) => {
        requireSession(request);
        return swaps.findTokens(request.body);
      },
    );
    app.post(
      '/deposit-swaps/quote',
      { config: ASKING, schema: { tags, body: depositSwapQuoteBody, response: { 200: depositSwapQuoteResponse } } },
      (request) => {
        requireSession(request);
        return swaps.quote(request.body);
      },
    );
    app.post(
      '/deposit-swaps/address',
      { schema: { tags, body: depositSwapAddressBody, response: { 200: depositSwapAddressResponse } } },
      (request) => {
        requireSession(request);
        return swaps.checkAddress(request.body);
      },
    );
    app.get('/deposit-swaps/fee', { schema: { tags, response: { 200: swapFeeResponse } } }, (request) =>
      swaps.fee(requireSession(request)),
    );
    app.get('/deposit-swaps/fee/held', { schema: { tags, response: { 200: swapFeesHeldResponse } } }, (request) =>
      swaps.feesHeld(requireSession(request)),
    );
    app.put(
      '/deposit-swaps/fee',
      { schema: { tags, body: swapFeeBody, response: { 200: swapFeeResponse } } },
      (request) => swaps.chooseFee(requireSession(request), request.body.keepBps),
    );
    app.put(
      '/deposit-swaps/fee/account',
      { schema: { tags, body: swapFeeAccountBody, response: { 200: swapFeeResponse } } },
      (request) => swaps.chooseFeeAccount(requireSession(request), request.body.address),
    );
    app.get('/deposit-swaps/providers', { schema: { tags, response: { 200: swapProvidersResponse } } }, (request) =>
      swaps.providers(requireSession(request)),
    );
    app.put(
      '/deposit-swaps/providers/:provider',
      {
        schema: { tags, params: swapProviderParams, body: swapProviderBody, response: { 200: swapProvidersResponse } },
      },
      (request) => swaps.chooseProvider(requireSession(request), request.params.provider, request.body.enabled),
    );
    app.get('/deposit-swaps/own', { schema: { tags, response: { 200: ownSwapsResponse } } }, (request) =>
      own.panel(requireSession(request)),
    );
    app.get('/deposit-swaps/own/costs', { schema: { tags, response: { 200: ownSwapCostsResponse } } }, (request) =>
      own.costs(requireSession(request)),
    );
    app.put(
      '/deposit-swaps/own/pause',
      { schema: { tags, body: ownSwapPauseBody, response: { 200: ownSwapsResponse } } },
      (request) => own.setPaused(requireSession(request), request.body.paused),
    );
    app.post(
      '/deposit-swaps/own/phrase',
      { schema: { tags, response: { 201: ownSwapPhraseResponse } } },
      async (request, reply) => {
        const created = await own.createPhrase(requireSession(request));
        return reply.code(201).header('cache-control', 'no-store').send(created);
      },
    );
    app.post(
      '/deposit-swaps/own/phrase/confirm',
      { schema: { tags, body: confirmOwnSwapPhraseBody, response: { 200: ownSwapsResponse } } },
      (request) => own.confirmPhrase(requireSession(request), request.body),
    );
    app.get(
      '/tenants/:tenantId/deposit-swaps',
      { schema: { tags, params: tenantParams, response: { 200: depositSwapsResponse } } },
      (request) => swaps.list(requireSession(request), request.params.tenantId),
    );
    app.post(
      '/tenants/:tenantId/deposit-swaps',
      { schema: { tags, params: tenantParams, body: openDepositSwapBody, response: { 201: depositSwapView } } },
      async (request, reply) => {
        const opened = await swaps.open(requireSession(request), request.params.tenantId, request.body);
        return reply.code(201).send(opened);
      },
    );
    app.post(
      '/tenants/:tenantId/deposit-swaps/gas',
      { schema: { tags, params: tenantParams, body: refillGasBody, response: { 201: depositSwapView } } },
      async (request, reply) => {
        const opened = await swaps.refillGas(requireSession(request), request.params.tenantId, request.body);
        return reply.code(201).send(opened);
      },
    );
    done();
  };
}
