import type {
  AgentOperationsResponse,
  AgentOperationView,
  ArchAccountResponse,
  CreatedManagedWalletResponse,
  ManagedWalletsResponse,
  ManagedWalletView,
  TradeOrdersResponse,
  PlacedOrderResponse,
  VenueAccountResponse,
  VenueMarketsResponse,
} from '@defigents/api-contract';
import { archWithdrawalNonce } from '@defigents/core';
import { queryAsOwner } from '@defigents/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { FakeArchGateway } from './support/fake-arch.ts';
import { FakeTransferNetwork, FakeVenueGateway } from './support/fake-network.ts';
import { fakeArchAddress, FakeSigner } from './support/fake-signer.ts';
import {
  errorCode,
  loginWithPasskey,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
} from './support/harness.ts';

const BASE = 'eip155:8453';
const BASE_USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const FRIEND = '0x00000000000000000000000000000000000000f1';

const signer = new FakeSigner();
const network = new FakeTransferNetwork();
const venue = new FakeVenueGateway();
const gateway = new FakeArchGateway();
let t: TestApp;
let alice: Account;
let tenant: string;
let wallet: ManagedWalletView;

const agents = (): string => `/api/tenants/${tenant}/agents`;
const arch = (path = '', id = wallet.id): string => `${agents()}/wallets/${id}/arch${path}`;
const own = (): string => wallet.evmAddress?.toLowerCase() ?? '';

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
}

async function read(id = wallet.id): Promise<ArchAccountResponse> {
  const response = await alice.client.get(arch('', id));
  expectStatus(response, 200);
  return response.body as ArchAccountResponse;
}

async function last(): Promise<AgentOperationView | undefined> {
  const response = await alice.client.get(`${agents()}/operations`);
  return (response.body as AgentOperationsResponse).operations[0];
}

const withdraw = (over: object = {}) =>
  alice.client.post(arch('/withdrawals'), { chain: BASE, amount: '15000000', destination: null, ...over });

/** An address in the book, usable a day after it was added: already now, when `ready`. */
async function book(address: string, ready: boolean): Promise<void> {
  const entry = { family: 'eip155', address, label: 'Mine' };
  expectStatus(await alice.client.post(`${agents()}/addresses`, entry), 201);
  if (ready) await makeReady(address);
}

async function makeReady(address: string): Promise<void> {
  await queryAsOwner(
    inject('ownerUrl'),
    `UPDATE withdrawal_addresses SET active_from = now() - interval '1 hour' WHERE tenant_id = $1 AND lower(address) = $2`,
    [tenant, address],
  );
}

beforeAll(async () => {
  t = await startApp({}, { signer, transferNetwork: network, venueGateway: venue, archGateway: gateway });
  alice = await setupAccount(t.app, 'Alice arch');
  tenant = alice.me.tenants[0]?.id ?? '';
  await signer.initialize('correct horse battery staple, twice');
  expectStatus(await alice.client.post(`${agents()}/activate`, { noticeVersion: 1 }), 200);
  const created = (await alice.client.post(`${agents()}/wallets`, { name: 'Arch', goal: 'airdrops' }))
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
  gateway.asked.length = 0;
  gateway.outcomes = [];
  signer.archSigned.length = 0;
});

describe('enabling Arch', () => {
  it('is for wallets with a phrase, asks for a passkey, and changes nothing before', async () => {
    expect(await read()).toMatchObject({ possible: true, account: null, minimum: '10000000', withdrawalFee: '100000' });
    expect((await read()).networks[1]).toEqual({ chain: BASE, asset: BASE_USDC });
    const single = await alice.client.post(`${agents()}/wallets/import`, {
      name: 'One key',
      goal: 'other',
      secret: `0x${'7'.repeat(64)}`,
    });
    expectStatus(single, 200);
    const { id } = single.body as ManagedWalletView;
    expect((await read(id)).possible).toBe(false);
    expect(errorCode(await alice.client.post(arch('/enable', id), {}))).toBe('WALLET_STATE');
    const later = await loginWithPasskey(t.app, alice.authenticator);
    expect(errorCode(await later.post(arch('/enable'), {}))).toBe('REAUTH_REQUIRED');
    expect(errorCode(await alice.client.post(arch('/deposit-addresses'), {}))).toBe('WALLET_STATE');
    expect(gateway.asked).toEqual([]);
  });

  it('keeps the account even when no ARCH came, but shows no deposit address without it', async () => {
    gateway.gift = 'down';
    expectStatus(await alice.client.post(arch('/enable'), {}), 200);
    const { account } = await read();
    expect(account).toMatchObject({ address: fakeArchAddress(wallet.id), equity: '250.5', canPayFees: false });
    expect(account?.maker).toEqual({ capital: '44000', exposure: '820000' });
    expect(errorCode(await alice.client.post(arch('/deposit-addresses'), {}))).toBe('TRANSFER_REFUSED');
  });

  it('asked again, only asks for the ARCH', async () => {
    gateway.gift = 'sent';
    expectStatus(await alice.client.post(arch('/enable'), {}), 200);
    expect(gateway.asked.map((a) => a.step)).toEqual(['read', 'claim-gas']);
    expect((await read()).account?.canPayFees).toBe(true);
  });
});

describe('a deposit to Arch', () => {
  it('has the addresses its bridge gives, asked again each time', async () => {
    const response = await alice.client.post(arch('/deposit-addresses'), {});
    expect(response.body).toEqual({ evm: gateway.addresses.eip155, solana: gateway.addresses.solana });
    expect(gateway.asked.map((a) => a.step)).toEqual(['read', 'challenge', 'deposit-addresses']);
  });

  it('stops when the bridge gives another address, or is closed', async () => {
    const { eip155 } = gateway.addresses;
    gateway.addresses.eip155 = FRIEND;
    const changed = await alice.client.post(arch('/deposit-addresses'), {});
    expect(JSON.stringify(changed.body)).toMatch(/other deposit addresses/);
    gateway.addresses.eip155 = eip155;
    gateway.open = { deposits: false, withdrawals: true };
    expect(JSON.stringify((await alice.client.post(arch('/deposit-addresses'), {})).body)).toMatch(/no deposits/);
    gateway.open = { deposits: true, withdrawals: true };
  });

  it('leaves the wallet only for an address of the book that is a day old', async () => {
    const deposit = (amount: string) => alice.client.post(arch('/deposits'), { chain: BASE, amount });
    expect(errorCode(await deposit('20000000'))).toBe('DESTINATION_NOT_ALLOWED');
    expect(network.broadcasts).toEqual([]);
    await book(gateway.addresses.eip155, true);
    expect(errorCode(await deposit('9999999'))).toBe('TRANSFER_REFUSED');
    const sent = await deposit('20000000');
    expectStatus(sent, 201);
    expect(sent.body).toMatchObject({
      kind: 'venue-deposit',
      venue: 'venue:arch',
      chain: BASE,
      asset: BASE_USDC,
      amount: '20000000',
      destination: gateway.addresses.eip155,
      status: 'sent',
    });
    expect(network.tracked).toEqual([(sent.body as AgentOperationView).id]);
  });
});

describe('a withdrawal from Arch', () => {
  it('refuses too little, too much, and an address outside the book', async () => {
    gateway.withdrawable = '20000000';
    expect(errorCode(await withdraw({ amount: '9999999' }))).toBe('TRANSFER_REFUSED');
    expect(errorCode(await withdraw({ amount: '20000001' }))).toBe('TRANSFER_REFUSED');
    expect(errorCode(await withdraw({ destination: FRIEND }))).toBe('DESTINATION_NOT_ALLOWED');
    expect(errorCode(await withdraw({ destination: 'nowhere' }))).toBe('INVALID_WALLET');
    await book(FRIEND, false);
    expect(errorCode(await withdraw({ destination: FRIEND }))).toBe('DESTINATION_NOT_ALLOWED');
    expect(signer.archSigned).toEqual([]);
  });

  it('takes the first one through its three transactions, each on a new block, and follows it', async () => {
    const response = await withdraw();
    expectStatus(response, 201);
    const operation = response.body as AgentOperationView;
    expect(operation).toMatchObject({
      kind: 'venue-withdraw',
      venue: 'venue:arch',
      chain: BASE,
      asset: BASE_USDC,
      amount: '15000000',
      destination: own(),
      status: 'confirmed',
      txHash: null,
      arrivedAt: null,
    });
    expect(signer.archSigned.map((s) => s.terms)).toEqual([
      { kind: 'open-ausd-account' },
      { kind: 'from-trading', amount: '15000000', sequence: '3', operator: '0e'.repeat(32) },
      {
        kind: 'bridge-out',
        amount: '15000000',
        routeId: 2,
        destination: null,
        nonce: archWithdrawalNonce(operation.id).toString(),
      },
    ]);
    expect(new Set(signer.archSigned.map((s) => s.blockhash)).size).toBe(3);
    expect(gateway.sent.map((s) => s.via)).toEqual(['chain', 'exchange', 'chain']);
    expect(venue.followed).toContain(operation.id);
  });

  it('takes only what is missing from the trading account, and nothing when it is all outside', async () => {
    gateway.holdsAusd = true;
    gateway.inWallet = '6000000';
    expectStatus(await withdraw(), 201);
    expect(signer.archSigned.map((s) => s.terms)).toMatchObject([
      { kind: 'from-trading', amount: '9000000' },
      { kind: 'bridge-out', amount: '15000000' },
    ]);
    signer.archSigned.length = 0;
    gateway.inWallet = '15000000';
    expectStatus(await withdraw(), 201);
    expect(signer.archSigned.map((s) => s.terms.kind)).toEqual(['bridge-out']);
  });

  it('signs again when the block was already old, and stops at any other refusal', async () => {
    gateway.outcomes = [{ refused: 'Recent blockhash is unknown or older than 150 blocks' }, 'done'];
    expectStatus(await withdraw(), 201);
    expect(signer.archSigned).toHaveLength(2);
    gateway.outcomes = [{ refused: 'the bridge is paused' }];
    const refused = await withdraw();
    expectStatus(refused, 422);
    expect(await last()).toMatchObject({ status: 'failed', error: 'the bridge is paused' });
  });

  it('is not over while a step has no outcome: the first stops it, the last is followed', async () => {
    gateway.inWallet = '0';
    gateway.outcomes = ['sent'];
    expect(errorCode(await withdraw())).toBe('VENUE_UNAVAILABLE');
    expect(gateway.sent).toHaveLength(1);
    expect((await last())?.status).toBe('failed');
    gateway.inWallet = '15000000';
    gateway.outcomes = ['unknown'];
    const response = await withdraw();
    expectStatus(response, 201);
    expect(response.body).toMatchObject({ status: 'sent' });
    expect(venue.followed).toContain((response.body as AgentOperationView).id);
  });

  it('goes to another address once usable, but while paused only to the wallet itself', async () => {
    await makeReady(FRIEND);
    const other = await withdraw({ destination: FRIEND.toUpperCase().replace('0X', '0x') });
    expectStatus(other, 201);
    expect(other.body).toMatchObject({ destination: FRIEND });
    expect(signer.archSigned.at(-1)?.terms).toMatchObject({ destination: FRIEND });
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/pause`, {}), 200);
    expect(errorCode(await withdraw({ destination: FRIEND }))).toBe('WALLET_PAUSED');
    expectStatus(await withdraw(), 201);
  });
});

describe('manual trading on Arch (Agents 9-6b)', () => {
  const BTC = 'venue:arch/perp:BTC';
  const order = { market: BTC, side: 'buy', size: '0.0003', type: 'market', leverage: 5 };
  const exits = { takeProfits: [{ price: '55000', percent: 100 }], stopLosses: [{ price: '45000', percent: 100 }] };
  const path = (rest = ''): string => `${agents()}/wallets/${wallet.id}/venues/arch${rest}`;
  const post = (rest: string, body: object): Promise<ApiResponse> => alice.client.post(path(rest), body);
  const reasonOf = (response: ApiResponse): string => (response.body as { error: { message: string } }).error.message;
  const placed = (response: ApiResponse) => {
    expectStatus(response, 201);
    return (response.body as PlacedOrderResponse).orders;
  };
  const cancel = async (id: string | undefined): Promise<void> => {
    expectStatus(await post(`/orders/${id ?? ''}/cancel`, {}), 200);
  };

  beforeAll(async () => {
    expectStatus(await alice.client.post(`${agents()}/wallets/${wallet.id}/resume`, {}), 200);
  });

  it('enables trading with the number of the last key the account has, and replaces only our own', async () => {
    const theirs = '0d'.repeat(32);
    gateway.keys = { nonce: 4, live: [theirs] };
    expect(errorCode(await post('/orders', order))).toBe('TRADING_NOT_ENABLED');
    expectStatus(await post('/trading', {}), 200);
    const approved = () => venue.submitted.filter((s) => s.venue === 'venue:arch').map((s) => [s.action, s.nonce]);
    const [[approval] = []] = approved();
    const first = (approval as { body: { agent: string } }).body.agent;
    expect(approved()).toEqual([[{ type: 'approve-key', body: { agent: first } }, 5]]);
    const account = fakeArchAddress(wallet.id);
    expect(venue.submitted.at(-1)).toMatchObject({ account, signature: 'ab'.repeat(64) });

    gateway.keys = { nonce: 5, live: [theirs, first] };
    expectStatus(await post('/trading', {}), 200);
    expect(approved().slice(1)).toMatchObject([
      [{ type: 'revoke-key', body: { agent: first } }, 6],
      [{ type: 'approve-key' }, 7],
    ]);
    const key = signer.tradingKeys.get(`${tenant}/${wallet.id}/venue:arch`)?.at(-1) ?? '';
    venue.approve(account, key, Date.UTC(2099, 0, 1));
    const read = await alice.client.get(path());
    expectStatus(read, 200);
    expect(read.body as VenueAccountResponse).toMatchObject({
      venue: 'venue:arch',
      account,
      trading: 'enabled',
      tradingKeyExpiresAt: '2099-01-01T00:00:00.000Z',
      deposit: null,
    });
    const { wallets } = (await alice.client.get(`${agents()}/wallets`)).body as ManagedWalletsResponse;
    expect(wallets.find((w) => w.id === wallet.id)?.archAddress).toBe(account);
  });

  it('takes orders up to the cap of the platform, and none post-only', async () => {
    const markets = (await alice.client.get(path('/markets'))).body as VenueMarketsResponse;
    expect(markets).toMatchObject({ venue: 'venue:arch', maxOrderNotional: '500' });
    expect(errorCode(await post('/orders', { ...order, size: '0.02' }))).toBe('PLATFORM_LIMIT');
    const postOnly = { ...order, type: 'limit', price: '49000', postOnly: true };
    expect(reasonOf(await post('/orders', postOnly))).toContain('no post-only');
  });

  it('sends the exits with a limit order, and after the fill of one at market', async () => {
    const atMarket = placed(await post('/orders', { ...order, ...exits }));
    const [entry] = atMarket;
    expect(atMarket.map((o) => [o.parentId, o.managedBy])).toEqual([
      [null, null],
      [null, entry?.id],
      [null, entry?.id],
    ]);
    await cancel(entry?.id);
    const limit = placed(await post('/orders', { ...order, ...exits, type: 'limit', price: '49000' }));
    const [parent] = limit;
    expect(limit.map((o) => o.parentId)).toEqual([null, parent?.id, parent?.id]);
    await cancel(parent?.id);
  });

  it('is part of Flatten all, and does not withdraw as the other venues do', async () => {
    expect(errorCode(await post('/withdrawals', { amount: '10000000' }))).toBe('TRANSFER_REFUSED');
    expectStatus(await post('/flatten', {}), 201);
    const listed = (await alice.client.get(path('/orders'))).body as TradeOrdersResponse;
    expect(listed.flatten?.status).toBe('open');
  });
});
