import { z } from 'zod';
import type { Vault } from '../vault/vault.ts';

/**
 * The signer's internal API (ADR 0039, 0041), reached only by the API over a private Docker network.
 * Every route is a POST with a JSON body (or a GET without one) and answers JSON. The tenant always
 * travels with the wallet: a key is found only under the workspace that owns it.
 */

const uuid = z.uuid();
const walletRef = z.object({ tenantId: uuid, walletId: uuid });
const passphrase = z.string().min(1).max(1024);

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  body: z.ZodType;
  handle: (vault: Vault, body: never) => Promise<unknown>;
}

const route = <S extends z.ZodType>(
  method: Route['method'],
  path: string,
  body: S,
  handle: (vault: Vault, body: z.infer<S>) => Promise<unknown>,
): Route => ({ method, path, body, handle });

const ok = { ok: true } as const;

/** A transfer to sign (Agents 2): the unsigned transaction built by the API and its claimed destination. */
const transferRequest = z.discriminatedUnion('family', [
  walletRef.extend({
    family: z.literal('eip155'),
    chainId: z.number().int().positive(),
    transaction: z
      .string()
      .regex(/^0x[0-9a-fA-F]+$/u)
      .max(4096),
    destination: z.string().regex(/^0x[0-9a-fA-F]{40}$/u),
  }),
  walletRef.extend({
    family: z.literal('solana'),
    transaction: z.base64().max(4096),
    destination: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u),
  }),
]);

export const ROUTES: readonly Route[] = [
  route('GET', '/status', z.undefined(), async (vault) => ({ state: await vault.state() })),
  route('POST', '/platform/initialize', z.object({ passphrase }), async (vault, body) => {
    await vault.initialize(body.passphrase);
    return ok;
  }),
  route('POST', '/platform/unlock', z.object({ passphrase }), async (vault, body) => {
    await vault.unlock(body.passphrase);
    return ok;
  }),
  route('POST', '/platform/lock', z.object({}), (vault) => {
    vault.lock();
    return Promise.resolve(ok);
  }),
  route('POST', '/platform/passphrase', z.object({ current: passphrase, next: passphrase }), async (vault, body) => ({
    rewrapped: await vault.changePassphrase(body.current, body.next),
  })),
  route('POST', '/wallets/create', walletRef, (vault, body) => vault.createWallet(body)),
  route(
    'POST',
    '/wallets/confirm',
    walletRef.extend({
      answers: z
        .array(z.object({ position: z.number().int().min(1).max(24), word: z.string().min(1).max(16) }))
        .min(2)
        .max(4),
    }),
    async (vault, body) => ({
      confirmed: await vault.confirmWallet({ tenantId: body.tenantId, walletId: body.walletId }, body.answers),
    }),
  ),
  route('POST', '/wallets/import', walletRef.extend({ secret: z.string().min(1).max(2048) }), (vault, body) =>
    vault.importWallet({ tenantId: body.tenantId, walletId: body.walletId }, body.secret),
  ),
  route('POST', '/wallets/export', walletRef, async (vault, body) => ({ secret: await vault.exportWallet(body) })),
  route('POST', '/sign/transfer', transferRequest, (vault, body) => vault.signTransfer(body)),
];
