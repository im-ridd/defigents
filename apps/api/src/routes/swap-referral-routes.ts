import {
  ownSwapReferralsResponse,
  recordSwapReferralPaymentBody,
  swapReferralApprovalBody,
  swapReferralBookResponse,
  swapReferralPersonParams,
  swapReferralShareBody,
  swapReferralSwapsResponse,
  swapReferrerBody,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { SwapReferralService } from '../deposit-swaps/swap-referrals.ts';
import { requireSession } from '../http/session.ts';

/** Who brings people to Swap: their own page, and the operator's book (docs/piani/fase-swap-3.md, S-3e). */
export function swapReferralRoutes(referrals: SwapReferralService): FastifyPluginCallbackZod {
  const tags = ['swap-referrals'];
  const own = { schema: { tags, response: { 200: ownSwapReferralsResponse } } };
  const book = { schema: { tags, response: { 200: swapReferralBookResponse } } };
  return (app, _options, done) => {
    app.get('/swap-referrals', own, (request) => referrals.own(requireSession(request)));
    app.put('/swap-referrals', { schema: { ...own.schema, body: swapReferrerBody } }, (request) =>
      referrals.saveAddress(requireSession(request), request.body.payoutAddress),
    );
    app.get('/swap-referrals/book', book, (request) => referrals.book(requireSession(request)));
    app.put('/swap-referrals/share', { schema: { ...book.schema, body: swapReferralShareBody } }, (request) =>
      referrals.chooseShare(requireSession(request), request.body.shareBps),
    );
    app.put(
      '/swap-referrals/book/:personId/approval',
      { schema: { ...book.schema, params: swapReferralPersonParams, body: swapReferralApprovalBody } },
      (request) => referrals.decide(requireSession(request), request.params.personId, request.body.approved),
    );
    app.get(
      '/swap-referrals/book/:personId/swaps',
      { schema: { tags, params: swapReferralPersonParams, response: { 200: swapReferralSwapsResponse } } },
      (request) => referrals.swapsOf(requireSession(request), request.params.personId),
    );
    app.post(
      '/swap-referrals/book/:personId/payments',
      { schema: { ...book.schema, params: swapReferralPersonParams, body: recordSwapReferralPaymentBody } },
      (request) => referrals.recordPayment(requireSession(request), request.params.personId, request.body),
    );
    done();
  };
}
