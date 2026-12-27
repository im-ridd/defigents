import {
  agentOperationView,
  archAccountResponse,
  archDepositAddressesResponse,
  archDepositBody,
  archWithdrawalBody,
  managedWalletParams,
} from '@defigents/api-contract';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { ArchAccountService } from '../agents/arch-accounts.ts';
import { requireSession } from '../http/session.ts';

const ok = z.object({ ok: z.literal(true) });

/** The money of a managed wallet on Arch (Agents 9-6a, ADR 0060). */
export function registerArchRoutes(
  app: FastifyInstance,
  arch: ArchAccountService,
  wallet: string,
  tags: string[],
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const base = `${wallet}/arch`;
  const params = managedWalletParams;
  typed.get(base, { schema: { tags, params, response: { 200: archAccountResponse } } }, (request) =>
    arch.account(requireSession(request), request.params),
  );
  typed.post(`${base}/enable`, { schema: { tags, params, response: { 200: ok } } }, async (request) => {
    await arch.enable(requireSession(request), request.params);
    return { ok: true as const };
  });
  typed.post(
    `${base}/deposit-addresses`,
    { schema: { tags, params, response: { 200: archDepositAddressesResponse } } },
    (request) => arch.depositAddresses(requireSession(request), request.params),
  );
  typed.post(
    `${base}/deposits`,
    { schema: { tags, params, body: archDepositBody, response: { 201: agentOperationView } } },
    async (request, reply) => {
      const operation = await arch.deposit(requireSession(request), request.params, request.body);
      return reply.code(201).send(operation);
    },
  );
  typed.post(
    `${base}/withdrawals`,
    { schema: { tags, params, body: archWithdrawalBody, response: { 201: agentOperationView } } },
    async (request, reply) => {
      const operation = await arch.withdraw(requireSession(request), request.params, request.body);
      return reply.code(201).send(operation);
    },
  );
}
