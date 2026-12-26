import { z } from 'zod';
import { cancelActionSchema, orderActionSchema } from '../venues/hyperliquid/actions.ts';
import { imperialCancelSchema, imperialOrderSchema } from '../venues/imperial/actions.ts';
import { pacificaCancelSchema, pacificaOrderSchema } from '../venues/pacifica/actions.ts';
import type { Vault } from '../vault/vault.ts';

/**
 * The signer's internal API (ADR 0039, 0041, 0042), reached only by the API and the engine over a
 * private Docker network, each with its own token. Every route is a POST with a JSON body (or a GET
 * without one) and answers JSON. The tenant always travels with the wallet: a key is found only
 * under the workspace that owns it.
 */

const uuid = z.uuid();
const walletRef = z.object({ tenantId: uuid, walletId: uuid });
const passphrase = z.string().min(1).max(1024);

/** Who calls: the API (everything) or the engine (orders, cancels, swaps and approvals only, ADR 0042). */
export type Caller = 'api' | 'engine';

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  body: z.ZodType;
  callers: readonly Caller[];
  handle: (vault: Vault, body: never) => Promise<unknown>;
}

const API_ONLY: readonly Caller[] = ['api'];
const TRADING: readonly Caller[] = ['api', 'engine'];

const route = <S extends z.ZodType>(
  method: Route['method'],
  path: string,
  body: S,
  handle: (vault: Vault, body: z.infer<S>) => Promise<unknown>,
  callers: readonly Caller[] = API_ONLY,
): Route => ({ method, path, body, callers, handle });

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

/** A swap or an approval to sign (Agents 3-8): the chain, and the transaction the worker built. */
const chainTransaction = walletRef.extend({
  chain: z.string().regex(/^(?:eip155:[1-9]\d{0,15}|solana:[1-9A-HJ-NP-Za-km-z]{32})$/u),
  transaction: z.string().min(1).max(65_536),
});

/** A wallet on a venue; the signer refuses any network but the one it is configured for. */
const venueRef = walletRef.extend({
  venue: z.string().min(1).max(64),
  network: z.enum(['mainnet', 'testnet']),
});
const expiresAfter = z.number().int().positive().nullable();
/** One of the venues' own actions; the venue's signer then checks it is that venue's. */
const venueOrder = z.union([orderActionSchema, pacificaOrderSchema, imperialOrderSchema]);
const venueCancel = z.union([cancelActionSchema, pacificaCancelSchema, imperialCancelSchema]);
/** Hex on Arbitrum, base64 on Solana: the venue's signer reads its own. */
const venueTransaction = z
  .string()
  .regex(/^[0-9a-zA-Z+/]+={0,2}$/u)
  .max(4096);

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
  route(
    'POST',
    '/sign/swap',
    chainTransaction.extend({ mandateId: uuid }),
    (vault, body) => vault.swaps.swap(body),
    TRADING,
  ),
  route(
    'POST',
    '/sign/approve',
    chainTransaction.extend({ mandateId: uuid.nullable() }),
    (vault, body) => vault.swaps.approve(body),
    TRADING,
  ),
  route('POST', '/venues/agent', venueRef, (vault, body) => vault.venues.approveAgent(body)),
  route(
    'POST',
    '/venues/agent-confirm',
    venueRef.extend({ address: z.string().min(32).max(64) }),
    async (vault, body) => {
      await vault.venues.confirmAgent(body);
      return ok;
    },
  ),
  route('POST', '/venues/agent-address', venueRef, (vault, body) => vault.venues.tradingAddress(body)),
  route(
    'POST',
    '/sign/venue-order',
    venueRef.extend({ mandateId: uuid.nullable(), action: venueOrder, expiresAfter }),
    (vault, body) => vault.venues.order(body),
    TRADING,
  ),
  route(
    'POST',
    '/sign/venue-cancel',
    venueRef.extend({ action: venueCancel, expiresAfter }),
    (vault, body) => vault.venues.cancel(body),
    TRADING,
  ),
  route('POST', '/sign/venue-withdraw', venueRef.extend({ amount: z.string().min(1).max(40) }), (vault, body) =>
    vault.venues.withdraw(body),
  ),
  route(
    'POST',
    '/sign/venue-class-transfer',
    venueRef.extend({ amount: z.string().min(1).max(40), toPerp: z.boolean() }),
    (vault, body) => vault.venues.classTransfer(body),
  ),
  route('POST', '/sign/venue-deposit', venueRef.extend({ transaction: venueTransaction }), (vault, body) =>
    vault.venues.deposit(body),
  ),
  route(
    'POST',
    '/sign/venue-call',
    venueRef.extend({ kind: z.enum(['withdraw', 'trading-key']), transaction: venueTransaction }),
    (vault, body) => vault.venues.call(body),
  ),
];
