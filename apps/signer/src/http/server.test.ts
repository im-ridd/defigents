import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { serializeTransaction } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, WALLET_1 } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import type { LogFields } from '../log.ts';
import { createVault } from '../vault/vault.ts';
import { DEFAULT_CAPS } from '../venues/caps.ts';
import { createSignerServer } from './server.ts';

// Low-entropy stand-ins: the signer only checks it is the same string.
const TOKEN = 'x'.repeat(40);
const ENGINE = 'e'.repeat(40);
const REF = { tenantId: TENANT_A, walletId: WALLET_1 };

let server: Server;
let base: string;
let logs: string[];
let store: MemoryStore;

beforeEach(async () => {
  store = createMemoryStore();
  store.addWallet(REF);
  logs = [];
  server = createSignerServer({
    vault: createVault({
      store,
      kdf: LIGHT_KDF,
      // An address reserved for documentation (RFC 5737).
      venues: { network: 'mainnet', caps: DEFAULT_CAPS, tradingKeyIps: ['203.0.113.7'] },
    }),
    apiToken: TOKEN,
    engineToken: ENGINE,
    log: (event: string, fields?: LogFields) => logs.push(JSON.stringify({ event, ...fields })),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function call(
  path: string,
  body?: unknown,
  token = TOKEN,
): Promise<{ status: number; json: unknown; cache: string | null }> {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json(), cache: response.headers.get('cache-control') };
}

const errorCode = (json: unknown): string | undefined => (json as { error?: { code?: string } }).error?.code;

describe('signer HTTP API', () => {
  it('answers the health check without a token and everything else only with it', async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    const denied = await call('/status', undefined, 'wrong-token');
    expect(denied.status).toBe(401);
    expect(errorCode(denied.json)).toBe('UNAUTHORIZED');
    expect((await call('/status')).json).toEqual({ state: 'uninitialized' });
  });

  it('goes through the platform life cycle', async () => {
    expect((await call('/platform/initialize', { passphrase: 'short' })).status).toBe(422);
    expect((await call('/platform/initialize', { passphrase: PASSPHRASE })).json).toEqual({ ok: true });
    expect((await call('/platform/lock', {})).json).toEqual({ ok: true });
    const locked = await call('/wallets/create', REF);
    expect(locked.status).toBe(423);
    expect(errorCode(locked.json)).toBe('SIGNER_LOCKED');
    const wrong = await call('/platform/unlock', { passphrase: 'wrong passphrase, sorry' });
    expect(errorCode(wrong.json)).toBe('WRONG_PASSPHRASE');
    expect((await call('/platform/unlock', { passphrase: PASSPHRASE })).json).toEqual({ ok: true });
    expect((await call('/status')).json).toEqual({ state: 'unlocked' });
  });

  it('creates, imports and exports wallets without ever logging a secret', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    const created = await call('/wallets/create', REF);
    expect(created.cache).toBe('no-store');
    const { phrase, confirmPositions } = created.json as { phrase: string; confirmPositions: number[] };
    const words = phrase.split(' ');
    const confirmed = await call('/wallets/confirm', {
      ...REF,
      answers: confirmPositions.map((position) => ({ position, word: words[position - 1] })),
    });
    expect(confirmed.json).toEqual({ confirmed: true });
    const exported = await call('/wallets/export', REF);
    expect(exported.json).toEqual({ secret: phrase });
    expect(exported.cache).toBe('no-store');

    const again = await call('/wallets/import', { ...REF, secret: ABANDON });
    expect(errorCode(again.json)).toBe('KEY_EXISTS');
    // The whole log, line by line: looking for the words in it finds some by chance ("all" is in "/wallets").
    const request = { event: 'request', method: 'POST', status: 200, ms: 0 };
    expect(logs.map((line) => ({ ...(JSON.parse(line) as object), ms: 0 }))).toEqual([
      { ...request, path: '/platform/initialize' },
      { ...request, path: '/wallets/create' },
      { ...request, path: '/wallets/confirm' },
      { ...request, path: '/wallets/export' },
      { ...request, path: '/wallets/import', status: 409, code: 'KEY_EXISTS' },
    ]);
  });

  it('refuses malformed requests', async () => {
    expect(errorCode((await call('/wallets/export', '{not json')).json)).toBe('INVALID_REQUEST');
    expect(errorCode((await call('/wallets/export', { tenantId: 'x', walletId: WALLET_1 })).json)).toBe(
      'INVALID_REQUEST',
    );
    expect(errorCode((await call('/nope', {})).json)).toBe('NOT_FOUND');
    const huge = await call('/wallets/import', { ...REF, secret: 'a'.repeat(100_000) });
    expect(huge.status).toBe(413);
    expect(logs.some((line) => line.includes('/nope'))).toBe(false);
  });

  it('signs a transfer to the address book and refuses the rest with stable codes', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    await call('/wallets/import', { ...REF, secret: ABANDON });
    const book = '0x52908400098527886e0f7030069857d2e4169ee7';
    store.signing.book.push({ tenantId: TENANT_A, family: 'eip155', address: book });
    const transfer = (to: string) => ({
      ...REF,
      family: 'eip155',
      chainId: 8453,
      destination: to,
      transaction: serializeTransaction({
        type: 'eip1559',
        chainId: 8453,
        nonce: 0,
        maxPriorityFeePerGas: 1n,
        maxFeePerGas: 2n,
        gas: 21_000n,
        to: to as `0x${string}`,
        value: 5n,
      }),
    });

    const unknown = await call('/sign/transfer', transfer(book));
    expect([unknown.status, errorCode(unknown.json)]).toEqual([404, 'WALLET_NOT_FOUND']);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    const paused = await call('/sign/transfer', transfer(book));
    expect([paused.status, errorCode(paused.json)]).toEqual([423, 'WALLET_PAUSED']);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    const signed = await call('/sign/transfer', transfer(book));
    expect(signed.status).toBe(200);
    expect(signed.cache).toBe('no-store');
    expect(signed.json).toMatchObject({ recipient: book, token: null, amount: '5' });

    const stranger = await call('/sign/transfer', transfer('0x8617e340b3d01fa5f11f306f4090fd50e238070d'));
    expect([stranger.status, errorCode(stranger.json)]).toEqual([403, 'DESTINATION_NOT_ALLOWED']);
    const garbage = await call('/sign/transfer', { ...transfer(book), transaction: '0x02c0' });
    expect([garbage.status, errorCode(garbage.json)]).toEqual([422, 'TX_REFUSED']);
    const malformed = await call('/sign/transfer', { ...transfer(book), family: 'bitcoin' });
    expect(errorCode(malformed.json)).toBe('INVALID_REQUEST');
  });

  it('lets the engine reach only orders and cancels, and answers venue refusals with stable codes', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    await call('/wallets/import', { ...REF, secret: ABANDON });
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    const venue = { ...REF, venue: 'venue:hyperliquid', network: 'mainnet' };
    const walletOnly = [
      '/wallets/export',
      '/venues/agent',
      '/venues/agent-confirm',
      '/sign/venue-withdraw',
      '/sign/venue-class-transfer',
      '/sign/transfer',
      '/sign/arch-access',
      '/sign/arch-transaction',
      '/wallets/addresses',
      '/status',
    ];
    for (const path of walletOnly) {
      const denied = await call(path, path === '/status' ? undefined : { ...venue, amount: '1' }, ENGINE);
      expect([path, denied.status, errorCode(denied.json)]).toEqual([path, 403, 'FORBIDDEN']);
    }
    const cancel = { ...venue, action: { type: 'scheduleCancel' }, expiresAfter: null };
    const noKey = await call('/sign/venue-cancel', cancel, ENGINE);
    expect([noKey.status, errorCode(noKey.json)]).toEqual([409, 'NO_TRADING_KEY']);
    expect((await call('/venues/agent', venue)).status).toBe(200);
    const cancelled = await call('/sign/venue-cancel', cancel, ENGINE);
    expect(cancelled.json).toMatchObject({ action: { type: 'scheduleCancel' }, expiresAfter: null });

    const order = {
      ...venue,
      mandateId: null,
      expiresAfter: null,
      action: {
        type: 'order',
        grouping: 'na',
        orders: [
          { a: 0, b: true, p: '100000', s: '0.001', r: false, t: { limit: { tif: 'Gtc' } }, c: `0x${'1'.repeat(32)}` },
        ],
      },
    };
    const refused = await call('/sign/venue-order', order, ENGINE);
    expect([refused.status, errorCode(refused.json)]).toEqual([403, 'MANDATE_REFUSED']);
    const testnet = await call('/sign/venue-order', { ...order, network: 'testnet' }, ENGINE);
    expect([testnet.status, errorCode(testnet.json)]).toEqual([422, 'ACTION_REFUSED']);
    const extra = { ...order, action: { ...order.action, vaultAddress: '0x0' } };
    expect(errorCode((await call('/sign/venue-order', extra, ENGINE)).json)).toBe('INVALID_REQUEST');
    expect(logs.some((line) => line.includes('"code":"MANDATE_REFUSED"'))).toBe(true);
  });

  it('activates a Pacifica key only once the API confirms the venue took it', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    await call('/wallets/import', { ...REF, secret: ABANDON });
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    const venue = { ...REF, venue: 'venue:pacifica', network: 'mainnet' };
    const action = { type: 'cancel_order', data: { symbol: 'SOL', order_id: 7 } };
    const cancel = { ...venue, action, expiresAfter: null };

    const approval = await call('/venues/agent', venue);
    expect(approval.status).toBe(200);
    const { agentAddress } = approval.json as { agentAddress: string };
    expect(approval.json).toMatchObject({ pending: true });
    const early = await call('/sign/venue-cancel', cancel, ENGINE);
    expect([early.status, errorCode(early.json)]).toEqual([409, 'NO_TRADING_KEY']);

    expect((await call('/venues/agent-confirm', { ...venue, address: agentAddress })).json).toEqual({ ok: true });
    const signed = await call('/sign/venue-cancel', cancel, ENGINE);
    expect(signed.json).toMatchObject({ action });
    const otherVenue = { ...cancel, action: { type: 'scheduleCancel' } };
    expect(errorCode((await call('/sign/venue-cancel', otherVenue, ENGINE)).json)).toBe('ACTION_REFUSED');
    const transfer = { ...venue, mandateId: null, expiresAfter: null, action: { type: 'transfer_funds', data: {} } };
    expect(errorCode((await call('/sign/venue-order', transfer, ENGINE)).json)).toBe('INVALID_REQUEST');
    // The server's address is nobody's business, the logs' included.
    expect(logs.some((line) => line.includes('203.0.113.7'))).toBe(false);
  });

  it('opens the money of a wallet on Arch to the API, and to the engine only the renewal of its key', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    await call('/wallets/import', { ...REF, secret: ABANDON });
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    const { addresses } = (await call('/wallets/addresses', REF)).json as { addresses: { arch: string } };
    const access = { ...REF, nonce: 'ab'.repeat(32), issuedAt: Math.floor(Date.now() / 1000) };
    expect((await call('/sign/arch-access', access)).json).toMatchObject({ address: addresses.arch });
    const open = { ...REF, kind: 'open-ausd-account', blockhash: '77'.repeat(32) };
    expect((await call('/sign/arch-transaction', open)).json).toMatchObject({ recipient: null });
    const unknown = await call('/sign/arch-transaction', { ...open, kind: 'deposit' });
    expect(errorCode(unknown.json)).toBe('INVALID_REQUEST');
    const renewal = { ...REF, venue: 'venue:arch', network: 'mainnet', nonce: 1 };
    const noKey = await call('/venues/agent-renew', renewal, ENGINE);
    expect([noKey.status, errorCode(noKey.json)]).toEqual([409, 'NO_TRADING_KEY']);
  });

  it('lets the engine ask for swaps and approvals, and reads them before any mandate', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    await call('/wallets/import', { ...REF, secret: ABANDON });
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    const garbage = { ...REF, chain: 'eip155:42161', transaction: '0x02c0' };
    const swap = await call('/sign/swap', { ...garbage, mandateId: '66666666-6666-4666-8666-666666666666' }, ENGINE);
    expect([swap.status, errorCode(swap.json)]).toEqual([422, 'TX_REFUSED']);
    const approve = await call('/sign/approve', { ...garbage, mandateId: null }, ENGINE);
    expect([approve.status, errorCode(approve.json)]).toEqual([422, 'TX_REFUSED']);
    const otherChain = await call('/sign/swap', { ...garbage, chain: 'cosmos:hub', mandateId: null }, ENGINE);
    expect(errorCode(otherChain.json)).toBe('INVALID_REQUEST');
  });

  it('opens deposit addresses for the API alone, and lets the engine only move their swaps on', async () => {
    await call('/platform/initialize', { passphrase: PASSPHRASE });
    const { phrase, confirmPositions } = (await call('/deposits/phrase', {})).json as {
      phrase: string;
      confirmPositions: number[];
    };
    const answers = confirmPositions.map((position) => ({ position, word: phrase.split(' ')[position - 1] }));
    expect((await call('/deposits/phrase/confirm', { answers })).json).toEqual({ confirmed: true });
    const asset = (coin: string): string => `eip155:42161/${coin}`;
    const [sellAsset, buyAsset] = [asset(`erc20:0x${'a'.repeat(40)}`), asset('slip44:60')];
    store.prices.set(sellAsset, { usd: '1', at: new Date(), decimals: 6, spam: false });
    const id = '66666666-6666-4666-8666-666666666666';
    const terms = {
      id,
      tenantId: TENANT_A,
      chain: 'eip155:42161',
      sellAsset,
      buyAsset,
      sellAmount: '5000000',
      minBuy: '1000',
      recipient: `0x${'1'.repeat(40)}`,
      refundTo: `0x${'2'.repeat(40)}`,
      feeBps: 0,
      feeTo: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect((await call('/deposits/open', terms)).json).toEqual({ address: expect.stringMatching(/^0x/u) as string });
    expect((await call('/deposits/open', { ...terms, sellAmount: '-5' })).status).toBe(400);
    for (const path of ['/deposits/open', '/deposits/phrase', '/deposits/pause', '/deposits/resume']) {
      expect((await call(path, path === '/deposits/open' ? terms : {}, ENGINE)).status).toBe(403);
    }
    const garbage = { ticketId: id, transaction: '0x02c0' };
    for (const step of ['swap', 'approve', 'deliver', 'refund', 'gas', 'fund', 'sweep', 'account']) {
      const answer = await call(`/deposits/sign/${step}`, garbage, ENGINE);
      expect([step, answer.status, errorCode(answer.json)]).toEqual([step, 422, 'TX_REFUSED']);
    }
    const unknown = await call('/deposits/sign/swap', { ...garbage, ticketId: WALLET_1 }, ENGINE);
    expect([unknown.status, errorCode(unknown.json)]).toEqual([404, 'TICKET_NOT_FOUND']);
    expect((await call('/deposits/pause', {})).json).toEqual({ ok: true });
    const again = await call('/deposits/open', { ...terms, id: WALLET_1 });
    expect([again.status, errorCode(again.json)]).toEqual([423, 'DEPOSITS_PAUSED']);
    expect(logs.some((line) => line.includes(phrase))).toBe(false);
  });
});
