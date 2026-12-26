import type {
  AgentOperationsResponse,
  AgentOperationView,
  CreatedManagedWalletResponse,
  CreateInviteResponse,
  ManagedWalletView,
  VenueAccountResponse,
} from '@defigents/api-contract';
import { schema, withTenant } from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeTransferNetwork, FakeVenueGateway } from './support/fake-network.ts';
import { FakeSigner } from './support/fake-signer.ts';
import {
  acceptInvite,
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  TestClient,
  type Account,
  type ApiResponse,
  type TestApp,
} from './support/harness.ts';

const USDC = 'eip155:42161/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const BRIDGE = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';

/** The system program: a valid Solana address that is nobody's key. */
const SOME_KEY = '1'.repeat(32);

const signer = new FakeSigner();
const network = new FakeTransferNetwork();
const venue = new FakeVenueGateway();
let t: TestApp;
let alice: Account;
let tenant: string;
let stranger: TestClient;
let wallet: ManagedWalletView;

const agents = (): string => `/api/tenants/${tenant}/agents`;
const hyperliquid = (): string => `${agents()}/wallets/${wallet.id}/venues/hyperliquid`;
const account = (): string => wallet.evmAddress?.toLowerCase() ?? '';

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function readAccount(client: TestClient = alice.client): Promise<VenueAccountResponse> {
  const response = await client.get(hyperliquid());
  expectStatus(response, 200);
  return response.body as VenueAccountResponse;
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
  t = await startApp({}, { signer, transferNetwork: network, venueGateway: venue, sleep: () => Promise.resolve() });
  alice = await setupAccount(t.app, 'Alice venues');
  tenant = alice.me.tenants[0]?.id ?? '';
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  stranger = (await acceptInvite(t.app, invite.url, 'Bob elsewhere')).client;
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 }), 200);
  const created = (await alice.client.post(`${agents()}/wallets`, { name: 'Perps', goal: 'trading' }))
    .body as CreatedManagedWalletResponse;
  const words = created.phrase.split(' ');
  const confirmed = await alice.client.post(`${agents()}/wallets/${created.wallet.id}/confirm`, {
    answers: created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' })),
  });
  expectStatus(confirmed, 200);
  wallet = confirmed.body as ManagedWalletView;
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  venue.submitAnswer = undefined;
  venue.refusedType = undefined;
  venue.down = false;
  signer.reachable = true;
});

describe('the Hyperliquid account of a managed wallet (Agents 3-5)', () => {
  it('reads the account of the wallet address, with where deposits go on the mainnet', async () => {
    const read = await readAccount();
    expect(read).toMatchObject({
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      account: account(),
      equity: '250.5',
      withdrawable: '200',
      trading: 'not-enabled',
      tradingKeyExpiresAt: null,
      deposit: { chain: 'eip155:42161', asset: USDC, bridge: BRIDGE, minimum: '5000000', decimals: 6 },
    });
    expect(read.positions).toEqual([expect.objectContaining({ market: 'venue:hyperliquid/perp:BTC', side: 'long' })]);
    expect(venue.reads.at(-1)).toEqual({ venue: 'venue:hyperliquid', network: 'mainnet', account: account() });
    expect(errorCode(await stranger.get(hyperliquid()))).toBe('NOT_FOUND');
  });

  it('shows the account while the signer is away, with trading unknown; says when the venue is', async () => {
    signer.reachable = false;
    expect((await readAccount()).trading).toBe('unknown');
    signer.reachable = true;
    venue.down = true;
    expect(errorCode(await alice.client.get(hyperliquid()))).toBe('VENUE_UNAVAILABLE');
  });

  it('enables trading after a fresh passkey check: a new key in the signer, approved on the venue', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${hyperliquid()}/trading`, {}))).toBe('REAUTH_REQUIRED');
    expectStatus(await alice.client.post(`${hyperliquid()}/trading`, {}), 200);
    const key = signer.tradingKeys.get(`${tenant}/${wallet.id}`)?.at(-1) ?? '';
    expect(venue.submitted.at(-1)).toMatchObject({
      venue: 'venue:hyperliquid',
      network: 'mainnet',
      account: account(),
      action: { type: 'approveAgent', agentAddress: key },
    });
    // Until the venue lists the key, trading is not on.
    expect((await readAccount()).trading).toBe('not-enabled');
    venue.approve(account(), key, Date.UTC(2027, 5, 1));
    expect(await readAccount()).toMatchObject({ trading: 'enabled', tradingKeyExpiresAt: '2027-06-01T00:00:00.000Z' });
    expect(await auditActions()).toContain('agents.venue.trading-enabled');
  });

  it("tells the venue's refusal and a missing answer apart when enabling trading", async () => {
    venue.submitAnswer = { status: 'refused', message: 'Must deposit before performing actions.' };
    const refused = await alice.client.post(`${hyperliquid()}/trading`, {});
    expectStatus(refused, 422);
    expect((refused.body as { error: { message: string } }).error.message).toMatch(/Must deposit/u);
    venue.submitAnswer = 'unknown';
    expect(errorCode(await alice.client.post(`${hyperliquid()}/trading`, {}))).toBe('VENUE_UNAVAILABLE');
    // A renewed key replaces the one the venue lists: trading is off until it is approved.
    expect((await readAccount()).trading).toBe('not-enabled');
  });

  it('withdraws to the wallet itself, records it, and lets it through while paused', async () => {
    const response = await alice.client.post(`${hyperliquid()}/withdrawals`, { amount: '25500000' });
    expectStatus(response, 201);
    expect(response.body).toMatchObject({
      kind: 'venue-withdraw',
      chain: 'eip155:42161',
      asset: USDC,
      amount: '25500000',
      destination: account(),
      status: 'confirmed',
      txHash: null,
      arrivedAt: null,
    });
    expect(venue.followed).toEqual([(response.body as AgentOperationView).id]);
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'withdraw', detail: '25.5' });
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    venue.submitAnswer = 'unknown';
    const unknown = await alice.client.post(`${hyperliquid()}/withdrawals`, { amount: '1000000' });
    expectStatus(unknown, 201);
    expect(unknown.body).toMatchObject({ status: 'sent', finishedAt: null });
    // The venue may have taken it: the wallet is watched all the same.
    expect(venue.followed.at(-1)).toBe((unknown.body as AgentOperationView).id);
    expect(errorCode(await alice.client.post(`${hyperliquid()}/trading`, {}))).toBe('WALLET_PAUSED');
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
    expect(await auditActions()).toContain('agents.venue.withdraw.sent');
  });

  it('tells when a withdrawal reached the wallet, and with which transaction (ADR 0052)', async () => {
    venue.down = true; // The worker cannot be asked to follow it: the withdrawal went out all the same.
    const response = await alice.client.post(`${hyperliquid()}/withdrawals`, { amount: '7000000' });
    expectStatus(response, 201);
    const { id } = response.body as AgentOperationView;
    const at = new Date('2026-12-25T18:00:00.000Z');
    await withTenant(t.database.db, { tenantId: tenant }, (tx) =>
      tx
        .update(schema.agentOperations)
        .set({ arrivedAt: at, txHash: '0xpaid' })
        .where(eq(schema.agentOperations.id, id)),
    );
    expect((await operations()).find((o) => o.id === id)).toMatchObject({
      status: 'confirmed',
      txHash: '0xpaid',
      arrivedAt: at.toISOString(),
    });
  });

  it("records the venue's refusal of a withdrawal with its reason", async () => {
    const followed = venue.followed.length;
    venue.submitAnswer = { status: 'refused', message: 'Insufficient balance for withdrawal' };
    expect(errorCode(await alice.client.post(`${hyperliquid()}/withdrawals`, { amount: '999000000' }))).toBe(
      'VENUE_REFUSED',
    );
    expect((await operations())[0]).toMatchObject({
      kind: 'venue-withdraw',
      status: 'failed',
      error: expect.stringMatching(/Insufficient balance/u) as unknown,
    });
    expect(venue.followed).toHaveLength(followed);
    expect(errorCode(await alice.client.post(`${hyperliquid()}/withdrawals`, { amount: '0' }))).toBe('INVALID_INPUT');
  });

  it('moves USDC between spot and perp without a passkey, also while paused (Agents 3-7c)', async () => {
    const move = (amount: string, direction: string): ReturnType<typeof alice.client.post> =>
      alice.client.post(`${hyperliquid()}/class-transfers`, { amount, direction });
    expectStatus(await move('12500000', 'to-perp'), 200);
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'class-transfer', detail: '12.5 to perp' });
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    expectStatus(await move('3000000', 'to-spot'), 200);
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'class-transfer', detail: '3 to spot' });
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
    venue.submitAnswer = { status: 'refused', message: 'Insufficient balance' };
    const refused = await move('999000000', 'to-perp');
    expect(errorCode(refused)).toBe('VENUE_REFUSED');
    venue.submitAnswer = 'unknown';
    expect(errorCode(await move('1000000', 'to-perp'))).toBe('VENUE_UNAVAILABLE');
    expect(errorCode(await move('1000000', 'sideways'))).toBe('INVALID_INPUT');
    expect(await auditActions()).toContain('agents.venue.class-transfer');
  });

  it("deposits USDC on Arbitrum to the venue's bridge, from 5 USDC, and follows it", async () => {
    expect(errorCode(await alice.client.post(`${hyperliquid()}/deposits`, { amount: '4999999' }))).toBe(
      'TRANSFER_REFUSED',
    );
    const response = await alice.client.post(`${hyperliquid()}/deposits`, { amount: '10000000' });
    expectStatus(response, 201);
    const deposit = response.body as AgentOperationView;
    expect(deposit).toMatchObject({ kind: 'venue-deposit', destination: BRIDGE, asset: USDC, status: 'sent' });
    expect(network.prepared.at(-1)).toMatchObject({ chain: 'eip155:42161', to: BRIDGE, amount: '10000000' });
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'deposit', detail: BRIDGE });
    expect(network.tracked).toContain(deposit.id);
    expect(await auditActions()).toContain('agents.venue.deposit.sent');
  });
});

describe('the Pacifica account of a managed wallet (Agents 8-3)', () => {
  const PROGRAM = 'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH';
  const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
  const SOLANA_USDC = `${SOLANA}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`;
  const pacifica = (): string => `${agents()}/wallets/${wallet.id}/venues/pacifica`;
  const read = async (): Promise<VenueAccountResponse> => {
    const response = await alice.client.get(pacifica());
    expectStatus(response, 200);
    return response.body as VenueAccountResponse;
  };
  const newestKey = (): string => signer.tradingKeys.get(`${tenant}/${wallet.id}/venue:pacifica`)?.at(-1) ?? '';

  it('is at the Solana address of the wallet, with where deposits go', async () => {
    expect(await read()).toMatchObject({
      venue: 'venue:pacifica',
      network: 'mainnet',
      account: wallet.solanaAddress,
      trading: 'not-enabled',
      deposit: { chain: SOLANA, asset: SOLANA_USDC, bridge: PROGRAM, minimum: '10000000', decimals: 6 },
    });
  });

  it('does not enable a key that no action would make known to the venue', async () => {
    const empty = vi
      .spyOn(signer, 'approveVenueAgent')
      .mockResolvedValueOnce({ agentAddress: SOME_KEY, pending: true, actions: [] });
    const confirm = vi.spyOn(signer, 'confirmVenueAgent');
    expect((await alice.client.post(`${pacifica()}/trading`, {})).status).toBeGreaterThanOrEqual(500);
    expect(confirm).not.toHaveBeenCalled();
    empty.mockRestore();
    confirm.mockRestore();
  });

  it('enables trading only once the venue took every step, the address limit included', async () => {
    const before = venue.submitted.length;
    venue.refusedType = 'list_agent_ip_whitelist';
    const refused = await alice.client.post(`${pacifica()}/trading`, {});
    expect(errorCode(refused)).toBe('VENUE_REFUSED');
    expect(venue.submitted.slice(before).map((s) => s.action.type)).toEqual([
      'bind_agent_wallet',
      'list_agent_ip_whitelist',
    ]);
    expect(signer.pendingKeys.has(newestKey())).toBe(true);
    expect((await read()).trading).toBe('not-enabled');

    venue.refusedType = undefined;
    expectStatus(await alice.client.post(`${pacifica()}/trading`, {}), 200);
    expect(venue.submitted.at(-1)).toMatchObject({ venue: 'venue:pacifica', account: wallet.solanaAddress });
    expect(signer.pendingKeys.has(newestKey())).toBe(false);
    expect(await read()).toMatchObject({ trading: 'enabled', tradingKeyExpiresAt: null });
  });

  it('stops at a step without an answer, and leaves the key waiting', async () => {
    const before = venue.submitted.length;
    venue.submitAnswer = 'unknown';
    expect(errorCode(await alice.client.post(`${pacifica()}/trading`, {}))).toBe('VENUE_UNAVAILABLE');
    expect(venue.submitted.length - before).toBe(1);
    expect((await read()).trading).toBe('not-enabled');
  });

  it("deposits through the venue's program on Solana, from 10 USDC", async () => {
    const small = await alice.client.post(`${pacifica()}/deposits`, { amount: '9999999' });
    expect(errorCode(small)).toBe('TRANSFER_REFUSED');
    const plain = network.prepared.length;
    const response = await alice.client.post(`${pacifica()}/deposits`, { amount: '15000000' });
    expectStatus(response, 201);
    expect(response.body).toMatchObject({
      kind: 'venue-deposit',
      chain: SOLANA,
      asset: SOLANA_USDC,
      amount: '15000000',
      venue: 'venue:pacifica',
      destination: PROGRAM,
      status: 'sent',
    });
    expect(network.moves.at(-1)).toEqual({
      venue: 'venue:pacifica',
      network: 'mainnet',
      account: wallet.solanaAddress,
      move: { kind: 'deposit', amount: '15000000' },
    });
    expect(network.prepared).toHaveLength(plain);
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'deposit', ref: { venue: 'venue:pacifica' } });
  });

  it('withdraws to the wallet itself on Solana', async () => {
    const response = await alice.client.post(`${pacifica()}/withdrawals`, { amount: '5000000' });
    expectStatus(response, 201);
    expect(response.body).toMatchObject({
      kind: 'venue-withdraw',
      chain: SOLANA,
      asset: SOLANA_USDC,
      destination: wallet.solanaAddress,
      status: 'confirmed',
    });
  });

  it('has no spot balance to move USDC from', async () => {
    const move = { amount: '1000000', direction: 'to-perp' };
    expect(errorCode(await alice.client.post(`${pacifica()}/class-transfers`, move))).toBe('INVALID_INPUT');
  });
});

describe('the Imperial account of a managed wallet (Agents 9-4, ADR 0057)', () => {
  const SOLANA_USDC = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const imperial = (): string => `${agents()}/wallets/${wallet.id}/venues/imperial`;
  const trading = async (): Promise<string> => {
    const response = await alice.client.get(imperial());
    expectStatus(response, 200);
    return (response.body as VenueAccountResponse).trading;
  };
  const newestKey = (): string => signer.tradingKeys.get(`${tenant}/${wallet.id}/venue:imperial`)?.at(-1) ?? '';
  /** The chain shows what the transactions broadcast did. */
  const land = (): void => {
    const broadcast = network.broadcast.bind(network);
    network.broadcast = (data) => {
      if (data.signed.includes(wallet.solanaAddress ?? '-')) venue.register(data.signed);
      return broadcast(data);
    };
  };

  it('deposits from 1 USDC with a call to its program', async () => {
    expect(errorCode(await alice.client.post(`${imperial()}/deposits`, { amount: '999999' }))).toBe('TRANSFER_REFUSED');
    const response = await alice.client.post(`${imperial()}/deposits`, { amount: '25000000' });
    expectStatus(response, 201);
    expect(response.body).toMatchObject({ kind: 'venue-deposit', venue: 'venue:imperial', asset: SOLANA_USDC });
    expect(network.moves.at(-1)).toMatchObject({ venue: 'venue:imperial', move: { kind: 'deposit' } });
  });

  it('leaves the trading key waiting while the chain does not show it', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(`${imperial()}/trading`, {}))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await alice.client.post(`${imperial()}/trading`, {}))).toBe('VENUE_UNAVAILABLE');
    expect(signer.pendingKeys.has(newestKey())).toBe(true);
    expect(await trading()).toBe('not-enabled');
  });

  it("says why the wallet's transaction cannot be made: the deposit comes first", async () => {
    network.prepareAnswer = { status: 'refused', reason: 'rejected', message: 'deposit first' };
    const refused = await alice.client.post(`${imperial()}/trading`, {});
    network.prepareAnswer = undefined;
    expect(errorCode(refused)).toBe('TRANSFER_REFUSED');
    expect(JSON.stringify(refused.body)).toContain('deposit first');
  });

  it('enables trading with a transaction of the wallet, read back from the chain, posting nothing', async () => {
    land();
    const posted = venue.submitted.length;
    expectStatus(await alice.client.post(`${imperial()}/trading`, {}), 200);
    expect(network.moves.at(-1)?.move).toEqual({ kind: 'trading-key', address: newestKey() });
    expect(signer.venueActions.at(-1)).toMatchObject({ kind: 'trading-key', ref: { venue: 'venue:imperial' } });
    expect(signer.pendingKeys.has(newestKey())).toBe(false);
    expect(await trading()).toBe('enabled');
    expect(venue.submitted).toHaveLength(posted);
  });

  it('withdraws with a transaction of the wallet, which is then followed on chain', async () => {
    const response = await alice.client.post(`${imperial()}/withdrawals`, { amount: '5000000' });
    expectStatus(response, 201);
    const operation = response.body as AgentOperationView;
    expect(operation).toMatchObject({
      kind: 'venue-withdraw',
      venue: 'venue:imperial',
      asset: SOLANA_USDC,
      amount: '5000000',
      destination: wallet.solanaAddress,
      status: 'sent',
    });
    expect(operation.txHash).not.toBeNull();
    expect(network.tracked).toContain(operation.id);
    expect(network.moves.at(-1)?.move).toEqual({ kind: 'withdraw', amount: '5000000' });
  });

  it('takes the trading key away without a passkey, once nothing is open there', async () => {
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.delete(`${imperial()}/trading`))).toBe('WALLET_STATE');
    venue.marginUsed = '0';
    expectStatus(await later.delete(`${imperial()}/trading`), 200);
    venue.marginUsed = '50.5';
    expect(network.moves.at(-1)?.move).toEqual({ kind: 'trading-key', address: null });
    expect(await trading()).toBe('not-enabled');
    expect((await auditActions()).at(-1)).toBe('agents.venue.trading-disabled');
    expect(errorCode(await alice.client.delete(`${hyperliquid()}/trading`))).toBe('VENUE_REFUSED');
  });
});

describe('the Hyperliquid account on the testnet (development)', () => {
  let testnet: TestApp;
  beforeAll(async () => {
    testnet = await startApp({ venueNetwork: 'testnet' }, { signer, transferNetwork: network, venueGateway: venue });
  });
  afterAll(async () => {
    await testnet.close();
  });

  it('reads the testnet and sends people to its faucet for deposits', async () => {
    // The same session, on an API configured for the testnet.
    const client = new TestClient(testnet.app);
    client.sessionToken = alice.client.sessionToken;
    const read = await client.get(hyperliquid());
    expectStatus(read, 200);
    expect(read.body).toMatchObject({ network: 'testnet', deposit: null });
    const refused = await client.post(`${hyperliquid()}/deposits`, { amount: '10000000' });
    expect(errorCode(refused)).toBe('TRANSFER_REFUSED');
    expect((refused.body as { error: { message: string } }).error.message).toMatch(/faucet/u);
  });
});
