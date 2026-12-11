import type {
  AgentOperationsResponse,
  AgentOperationView,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
  TransferQuoteResponse,
} from '@defigents/api-contract';
import { queryAsOwner } from '@defigents/db/testing';
import { schema, withTenant } from '@defigents/db';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { FAKE_MAX, FakeTransferNetwork } from './support/fake-network.ts';
import { FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const ARBITRUM = 'eip155:42161';
const ETH = `${ARBITRUM}/slip44:60`;
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cC2239327C5EDb3A432268e5831`;
const BOOK = '0x52908400098527886E0F7030069857D2E4169EE7';
const WAITING = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SOLANA_BOOK = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

const signer = new FakeSigner();
const network = new FakeTransferNetwork();
let t: TestApp;
let alice: Account;
let tenant: string;
let stranger: TestClient;
let source: ManagedWalletView;
let other: ManagedWalletView;

const agents = (): string => `/api/tenants/${tenant}/agents`;
const transfers = (walletId = source.id): string => `${agents()}/wallets/${walletId}/transfers`;
const send = (body: object, client: TestClient = alice.client): Promise<ApiResponse> =>
  client.post(transfers(), { chain: ARBITRUM, asset: ETH, amount: '1000', destination: BOOK, ...body });

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function confirmedWallet(name: string): Promise<ManagedWalletView> {
  const created = (await alice.client.post(`${agents()}/wallets`, { name, goal: 'trading' }))
    .body as CreatedManagedWalletResponse;
  const words = created.phrase.split(' ');
  const response = await alice.client.post(`${agents()}/wallets/${created.wallet.id}/confirm`, {
    answers: created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' })),
  });
  expectStatus(response, 200);
  return response.body as ManagedWalletView;
}

/** Adds an address to the book and makes it usable now, as 24 hours later. */
async function usableAddress(family: 'eip155' | 'solana', address: string): Promise<void> {
  expectStatus(await alice.client.post(`${agents()}/addresses`, { family, address, label: 'Mine' }), 201);
  await queryAsOwner(
    inject('ownerUrl'),
    `UPDATE withdrawal_addresses SET active_from = now() - interval '1 hour' WHERE tenant_id = $1 AND lower(address) = lower($2)`,
    [tenant, address],
  );
}

async function operations(): Promise<AgentOperationView[]> {
  const response = await alice.client.get(`${agents()}/operations`);
  expectStatus(response, 200);
  return (response.body as AgentOperationsResponse).operations;
}

async function auditActions(): Promise<string[]> {
  const rows = await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
    tx.select({ action: schema.auditLog.action }).from(schema.auditLog).orderBy(schema.auditLog.seq),
  );
  return rows.map((r) => r.action);
}

beforeAll(async () => {
  t = await startApp({}, { signer, transferNetwork: network });
  alice = await setupAccount(t.app, 'Alice transfers');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  stranger = (await acceptInvite(t.app, invite.url, 'Bob elsewhere')).client;
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 }), 200);
  source = await confirmedWallet('Trading');
  other = await confirmedWallet('Savings');
  await usableAddress('eip155', BOOK);
  await usableAddress('solana', SOLANA_BOOK);
  expectStatus(
    await alice.client.post(`${agents()}/addresses`, { family: 'eip155', address: WAITING, label: 'New' }),
    201,
  );
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  network.prepareAnswer = undefined;
  network.broadcastAnswer = undefined;
  network.payInstead = undefined;
  signer.refuseDestination = false;
});

describe('transfers of managed wallets (Agents 2)', () => {
  it('quotes a transfer without a passkey check and without recording anything', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    const response = await later.post(`${transfers()}/quote`, {
      chain: ARBITRUM,
      asset: ETH,
      amount: 'max',
      destination: BOOK,
    });
    expectStatus(response, 200);
    expect(response.body).toEqual({
      chain: ARBITRUM,
      asset: ETH,
      destination: BOOK.toLowerCase(),
      amount: FAKE_MAX,
      fee: '21',
      maxFee: '42',
    } satisfies TransferQuoteResponse);
    expect(network.prepared.at(-1)).toMatchObject({ from: source.evmAddress?.toLowerCase(), amount: 'max' });
    expect(await operations()).toEqual([]);
  });

  it('sends to a usable address of the book after a fresh passkey check, and follows it', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await send({}, later))).toBe('REAUTH_REQUIRED');
    const response = await send({ asset: USDC, amount: '2500000' });
    expectStatus(response, 201);
    const operation = response.body as AgentOperationView;
    expect(operation).toMatchObject({
      walletId: source.id,
      chain: ARBITRUM,
      asset: USDC,
      amount: '2500000',
      fee: '21',
      destination: BOOK.toLowerCase(),
      status: 'sent',
      error: null,
    });
    expect(operation.txHash).toMatch(/^0x\d{64}$/u);
    expect(signer.transfers.at(-1)).toMatchObject({
      tenantId: tenant,
      walletId: source.id,
      family: 'eip155',
      chainId: 42_161,
      destination: BOOK.toLowerCase(),
    });
    expect(network.broadcasts.at(-1)?.signed).toMatch(/^signed:/u);
    expect(network.tracked).toContain(operation.id);
    expect(await auditActions()).toContain('agents.transfer.sent');
    expect(errorCode(await send({}, stranger))).toBe('NOT_FOUND');
    expect(errorCode(await stranger.get(`${agents()}/operations`))).toBe('NOT_FOUND');
  });

  it('sends to another managed wallet of the workspace, and on Solana to the book', async () => {
    expectStatus(await send({ destination: other.evmAddress ?? '' }), 201);
    const solana = await send({ chain: SOLANA, asset: `${SOLANA}/slip44:501`, destination: SOLANA_BOOK });
    expectStatus(solana, 201);
    expect(signer.transfers.at(-1)).toMatchObject({ family: 'solana', destination: SOLANA_BOOK });
  });

  it('refuses an address still waiting its 24 hours, or a stranger, before building anything', async () => {
    const built = network.prepared.length;
    expect(errorCode(await send({ destination: WAITING }))).toBe('DESTINATION_NOT_ALLOWED');
    expect(errorCode(await send({ destination: '0x000000000000000000000000000000000000dEaD' }))).toBe(
      'DESTINATION_NOT_ALLOWED',
    );
    expect(errorCode(await send({ destination: 'nope' }))).toBe('INVALID_WALLET');
    expect(errorCode(await send({ asset: `${SOLANA}/slip44:501` }))).toBe('INVALID_WALLET');
    expect(network.prepared).toHaveLength(built);
  });

  it('records a refusal of the chain, of the signer or of the node, with its reason', async () => {
    network.prepareAnswer = { status: 'refused', reason: 'insufficient-funds', message: 'Not enough of this token' };
    const poor = await send({});
    expectStatus(poor, 422);
    expect(errorCode(poor)).toBe('TRANSFER_REFUSED');
    network.prepareAnswer = undefined;
    signer.refuseDestination = true;
    expect(errorCode(await send({}))).toBe('DESTINATION_NOT_ALLOWED');
    signer.refuseDestination = false;
    network.broadcastAnswer = { status: 'refused', reason: 'rejected', message: 'The network refused: nonce too low' };
    expect(errorCode(await send({}))).toBe('TRANSFER_REFUSED');
    const failed = (await operations()).filter((o) => o.status === 'failed').map((o) => o.error);
    expect(failed).toEqual(
      expect.arrayContaining([
        'Not enough of this token',
        expect.stringMatching(/address of the book/u),
        'The network refused: nonce too low',
      ]),
    );
    expect(await auditActions()).toContain('agents.transfer.refused');
  });

  it('never broadcasts what pays someone else than asked', async () => {
    const sent = network.broadcasts.length;
    network.payInstead = '0x000000000000000000000000000000000000dead';
    expectStatus(await send({}), 500);
    expect(network.broadcasts).toHaveLength(sent);
    expect((await operations())[0]).toMatchObject({ status: 'failed', txHash: null });
  });

  it('follows a broadcast whose outcome is unknown, and says when the chains cannot be reached', async () => {
    network.broadcastAnswer = 'unknown';
    const unknown = await send({});
    expectStatus(unknown, 201);
    expect(unknown.body).toMatchObject({ status: 'sent' });
    network.broadcastAnswer = undefined;
    network.prepareAnswer = 'down';
    expect(errorCode(await send({}))).toBe('TRANSFERS_UNAVAILABLE');
  });

  it('holds a wallet while one of its transfers is prepared, and frees it from a request that died', async () => {
    const [row] = await withTenant(t.database.db, { tenantId: tenant, userId: alice.me.user.id }, (tx) =>
      tx
        .insert(schema.agentOperations)
        .values({ tenantId: tenant, walletId: source.id, chainId: ARBITRUM, assetId: ETH, destination: BOOK })
        .returning(),
    );
    expect(errorCode(await send({}))).toBe('TRANSFER_IN_PROGRESS');
    await queryAsOwner(
      inject('ownerUrl'),
      `UPDATE agent_operations SET created_at = now() - interval '5 minutes', tx_hash = '0xdied' WHERE id = $1`,
      [row?.id],
    );
    expectStatus(await send({}), 201);
    const recovered = (await operations()).find((o) => o.id === row?.id);
    expect(recovered).toMatchObject({ status: 'sent', txHash: '0xdied' });
    expect(network.tracked).toContain(row?.id);
  });

  it('sends nothing from a paused wallet, nor while Agents is paused', async () => {
    expectStatus(await alice.client.post(`${agents()}/wallets/${source.id}/pause`, {}), 200);
    expect(errorCode(await send({}))).toBe('WALLET_PAUSED');
    expectStatus(await alice.client.post(`${agents()}/wallets/${source.id}/resume`, {}), 200);
    expectStatus(await alice.client.post(`${agents()}/pause`, {}), 200);
    expect(errorCode(await send({}))).toBe('WALLET_PAUSED');
    expectStatus(await alice.client.post(`${agents()}/resume`, {}), 200);
  });
});
