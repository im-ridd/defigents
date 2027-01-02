import { z } from 'zod';
import { archCancelSchema, archOrderSchema } from '../venues/arch/actions.ts';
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

/** The words that prove a phrase was saved. */
const confirmationAnswers = z
  .array(z.object({ position: z.number().int().min(1).max(24), word: z.string().min(1).max(16) }))
  .min(2)
  .max(4);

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
const venueOrder = z.union([orderActionSchema, pacificaOrderSchema, imperialOrderSchema, archOrderSchema]);
const venueCancel = z.union([cancelActionSchema, pacificaCancelSchema, imperialCancelSchema, archCancelSchema]);
/** Hex on Arbitrum, base64 on Solana: the venue's signer reads its own. */
const venueTransaction = z
  .string()
  .regex(/^[0-9a-zA-Z+/]+={0,2}$/u)
  .max(4096);

/** Arch writes keys and hashes as 32 bytes in hex, and counts in whole numbers of 64 bits. */
const hex32 = z.string().regex(/^[0-9a-f]{64}$/u);
const wholeNumber = z
  .string()
  .regex(/^\d{1,20}$/u)
  .refine((text) => BigInt(text) < 1n << 64n, 'a 64-bit number');
const keyNonce = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER - 100);
const archStep = walletRef.extend({ blockhash: hex32 });
const archTransactionRequest = z.discriminatedUnion('kind', [
  archStep.extend({ kind: z.literal('open-ausd-account') }),
  archStep.extend({
    kind: z.literal('from-trading'),
    amount: wholeNumber,
    sequence: wholeNumber,
    operator: hex32,
  }),
  archStep.extend({
    kind: z.literal('bridge-out'),
    amount: wholeNumber,
    routeId: z.number().int().nonnegative(),
    destination: z
      .string()
      .regex(/^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/u)
      .nullable(),
    nonce: wholeNumber,
  }),
]);

/** Swaps through deposit addresses of ours (ADR 0063). The signer reads the terms again on its own. */
const payee = z
  .string()
  .regex(/^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/u)
  .max(44);
const assetId = z.string().min(3).max(200);
const units = z
  .string()
  .regex(/^[1-9]\d{0,77}$/u)
  .transform(BigInt);
const ticketTerms = z.object({
  id: uuid,
  tenantId: uuid,
  chain: z.string().min(1).max(64),
  sellAsset: assetId,
  buyAsset: assetId,
  sellAmount: units,
  minBuy: units,
  recipient: payee,
  refundTo: payee,
  feeBps: z.number().int().min(0).max(1000),
  feeTo: payee.nullable(),
  repayBps: z.number().int().min(0).max(1000).default(0),
  expiresAt: z.iso.datetime().transform((text) => new Date(text)),
});
const ticketTransaction = z.object({ ticketId: uuid, transaction: z.string().min(1).max(65_536) });

/** What may be signed for a ticket: by whoever moves the swaps on, API or engine. */
const TICKET_STEPS = [
  'swap',
  'approve',
  'deliver',
  'refund',
  'fee',
  'repay',
  'gas',
  'fund',
  'sweep',
  'account',
] as const;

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
  route('POST', '/wallets/confirm', walletRef.extend({ answers: confirmationAnswers }), async (vault, body) => ({
    confirmed: await vault.confirmWallet({ tenantId: body.tenantId, walletId: body.walletId }, body.answers),
  })),
  route('POST', '/wallets/import', walletRef.extend({ secret: z.string().min(1).max(2048) }), (vault, body) =>
    vault.importWallet({ tenantId: body.tenantId, walletId: body.walletId }, body.secret),
  ),
  route('POST', '/wallets/export', walletRef, async (vault, body) => ({ secret: await vault.exportWallet(body) })),
  route('POST', '/wallets/addresses', walletRef, async (vault, body) => ({ addresses: await vault.addresses(body) })),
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
  route(
    'POST',
    '/venues/agent',
    venueRef.extend({ keys: z.object({ nonce: keyNonce, live: z.array(hex32).max(20) }).optional() }),
    (vault, body) => vault.venues.approveAgent(body),
  ),
  // The engine renews a key that is about to expire: the same key, for the same wallet.
  route(
    'POST',
    '/venues/agent-renew',
    venueRef.extend({ nonce: keyNonce }),
    (vault, body) => vault.venues.renewAgent(body),
    TRADING,
  ),
  route(
    'POST',
    '/sign/arch-access',
    walletRef.extend({ nonce: hex32, issuedAt: z.number().int().positive() }),
    (vault, body) => vault.arch.access(body),
  ),
  route('POST', '/sign/arch-transaction', archTransactionRequest, (vault, body) => vault.arch.transaction(body)),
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
  route('GET', '/deposits/status', z.undefined(), (vault) => vault.deposits.status(), TRADING),
  route('POST', '/deposits/phrase', z.object({}), (vault) => vault.deposits.createPhrase()),
  route('POST', '/deposits/phrase/confirm', z.object({ answers: confirmationAnswers }), async (vault, body) => ({
    confirmed: await vault.deposits.confirmPhrase(body.answers),
  })),
  route('POST', '/deposits/pause', z.object({}), async (vault) => {
    await vault.deposits.pause();
    return ok;
  }),
  route('POST', '/deposits/resume', z.object({}), async (vault) => {
    await vault.deposits.resume();
    return ok;
  }),
  route('POST', '/deposits/open', ticketTerms, (vault, body) => vault.deposits.open(body)),
  ...TICKET_STEPS.map((step) =>
    route('POST', `/deposits/sign/${step}`, ticketTransaction, (vault, body) => vault.deposits[step](body), TRADING),
  ),
];
