import { randomUUID } from 'node:crypto';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresVenueMoveStore } from '../src/venue-move-store.ts';
import { PostgresVenueValueStore } from '../src/venue-value-store.ts';

const ARBITRUM = 'eip155:42161';
const USDC = `${ARBITRUM}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
const SENT = new Date('2026-12-25T18:00:00Z');
const later = (seconds: number): Date => new Date(SENT.getTime() + seconds * 1000);

let handle: DatabaseHandle;
let store: PostgresVenueMoveStore;
let member: TelegramMember;
const tenantId = randomUUID();
const walletId = randomUUID();
const readerId = randomUUID();
const account = `0x${randomUUID().replaceAll('-', '')}00000000`;

type NewOperation = Partial<typeof schema.agentOperations.$inferInsert>;

async function operation(over: NewOperation): Promise<string> {
  const id = randomUUID();
  await withTenant(handle.db, { tenantId }, (tx) =>
    tx.insert(schema.agentOperations).values({
      id,
      tenantId,
      walletId,
      kind: 'venue-withdraw',
      chainId: ARBITRUM,
      assetId: USDC,
      destination: account,
      status: 'confirmed',
      amount: '25000000',
      sentAt: SENT,
      finishedAt: SENT,
      ...over,
    }),
  );
  return id;
}

async function movement(hash: string, at: Date, delta: string, assetId = USDC): Promise<void> {
  const key = { tenantId, walletId: readerId, chainId: ARBITRUM, hash };
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.walletTransactions).values({
      ...key,
      blockNumber: 1n,
      ts: at,
      status: 'success',
      kind: 'receive',
      feeAssetId: `${ARBITRUM}/slip44:60`,
      complete: true,
      source: 'test',
    });
    await tx.insert(schema.walletMovements).values({ ...key, assetId, delta });
  });
}

async function row(id: string): Promise<typeof schema.agentOperations.$inferSelect | undefined> {
  const [found] = await withTenant(handle.db, { tenantId }, (tx) =>
    tx.select().from(schema.agentOperations).where(eq(schema.agentOperations.id, id)),
  );
  return found;
}

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresVenueMoveStore(handle.db);
  await withTenant(handle.db, { tenantId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'venue moves test' });
    await tx.insert(schema.managedWallets).values({
      id: walletId,
      tenantId,
      name: 'Perps',
      goal: 'trading',
      origin: 'created',
      state: 'active',
      evmAddress: account,
      confirmedAt: new Date(),
    });
    await tx.insert(schema.wallets).values({
      id: readerId,
      tenantId,
      namespace: 'eip155',
      address: account,
      label: 'Perps',
      kind: 'execution',
      managedWalletId: walletId,
    });
  });
  member = await telegramMember(handle.db, tenantId);
  const owner = createDatabase({ connectionString: inject('ownerUrl') });
  await owner.db
    .insert(schema.assets)
    .values({ id: USDC, chainId: ARBITRUM, source: 'test', symbol: 'USDC', decimals: 6 })
    .onConflictDoUpdate({ target: schema.assets.id, set: { symbol: 'USDC', decimals: 6 } });
  await owner.close();
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresVenueMoveStore', () => {
  it('gives a withdrawal on its way with the wallet that reads its address, to its workspace only', async () => {
    const operationId = await operation({});
    expect(await store.awaiting({ tenantId, operationId })).toEqual({
      kind: 'venue-withdraw',
      // Not written on the moves of when each chain had one.
      venue: 'venue:hyperliquid',
      chain: ARBITRUM,
      asset: USDC,
      amount: 25_000_000n,
      sentAt: SENT,
      account,
      readers: [readerId],
      claimed: new Set(),
    });
    expect(await store.awaiting({ tenantId: randomUUID(), operationId })).toBeUndefined();
  });

  it('knows the exchange a move was written for', async () => {
    const operationId = await operation({ venue: 'venue:pacifica' });
    expect(await store.awaiting({ tenantId, operationId })).toMatchObject({ venue: 'venue:pacifica' });
  });

  it('is over with its transaction where the wallet itself moves the money, once that is final', async () => {
    const imperial = { venue: 'venue:imperial', txHash: '0xown' };
    for (const kind of ['venue-deposit', 'venue-withdraw']) {
      const final = await operation({ ...imperial, kind });
      const arrival = { key: '0xown', at: SENT, amount: 25_000_000n };
      expect(await store.awaiting({ tenantId, operationId: final })).toMatchObject({ arrival });
      const pending = await operation({ ...imperial, kind, status: 'sent', finishedAt: null });
      expect((await store.awaiting({ tenantId, operationId: pending }))?.arrival).toBeUndefined();
    }
    const asked = await operation({ venue: 'venue:pacifica', kind: 'venue-deposit', txHash: '0xother' });
    expect((await store.awaiting({ tenantId, operationId: asked }))?.arrival).toBeUndefined();
  });

  it('awaits nothing of a transfer, nor of a move that did not leave', async () => {
    const plain = await operation({ kind: 'transfer', txHash: '0x01' });
    const refused = await operation({ status: 'failed', sentAt: null });
    expect(await store.awaiting({ tenantId, operationId: plain })).toBeUndefined();
    expect(await store.awaiting({ tenantId, operationId: refused })).toBeUndefined();
  });

  it('finds what the wallet received of the asset since the withdrawal left', async () => {
    const operationId = await operation({});
    const move = await store.awaiting({ tenantId, operationId });
    if (!move) throw new Error('not awaited');
    await movement('0xbefore', later(-3600), '24000000');
    await movement('0xspent', later(200), '-24000000');
    await movement('0xgas', later(210), '24000000', `${ARBITRUM}/slip44:60`);
    await movement('0xpaid', later(261), '24000000');
    expect(await store.received({ tenantId, operationId }, move)).toEqual([
      { key: '0xpaid', at: later(261), amount: 24_000_000n },
    ]);
  });

  it('ends a withdrawal the venue never answered about, with its payment, which ends no other', async () => {
    const operationId = await operation({ status: 'sent', finishedAt: null });
    const other = await operation({});
    const ref = { tenantId, operationId };
    const move = await store.awaiting(ref);
    if (!move) throw new Error('not awaited');
    await store.arrived(ref, move, { key: '0xpaid', at: later(261), amount: 24_000_000n });
    await store.arrived(ref, move, { key: '0xagain', at: later(900), amount: 24_000_000n });
    const ended = await row(operationId);
    expect(ended).toMatchObject({ status: 'confirmed', txHash: '0xpaid', arrivedAt: later(261) });
    expect(ended?.finishedAt).toBeInstanceOf(Date);
    expect(await store.awaiting(ref)).toBeUndefined();
    expect((await store.awaiting({ tenantId, operationId: other }))?.claimed).toEqual(new Set(['0xpaid']));
  });

  it('keeps the transaction and the end of a deposit, and tells its credit by its moment', async () => {
    const deposit = { kind: 'venue-deposit', txHash: '0xdeposit' };
    const operationId = await operation(deposit);
    const other = await operation(deposit);
    const ref = { tenantId, operationId };
    const move = await store.awaiting(ref);
    if (!move) throw new Error('not awaited');
    await store.arrived(ref, move, { key: later(70).toISOString(), at: later(70), amount: 25_000_000n });
    expect(await row(operationId)).toMatchObject({ txHash: '0xdeposit', finishedAt: SENT, arrivedAt: later(70) });
    const claimed = (await store.awaiting({ tenantId, operationId: other }))?.claimed;
    expect(claimed).toEqual(new Set([later(70).toISOString()]));
  });

  it('gives a move with Arch the account the wallet has there, and ends it without a transaction', async () => {
    const venue = { venue: 'venue:arch', destination: account };
    const early = await operation(venue);
    // Not enabled there: there is no account to look at.
    expect(await store.awaiting({ tenantId, operationId: early })).toBeUndefined();
    const address = 'ab'.repeat(32);
    await withTenant(handle.db, { tenantId }, (tx) =>
      tx.insert(schema.archAccounts).values({
        tenantId,
        walletId,
        address,
        evmDepositAddress: `0x${'1'.repeat(40)}`,
        solanaDepositAddress: 'So11111111111111111111111111111111111111112',
      }),
    );
    expect(await new PostgresVenueValueStore(handle.db).archAddress({ tenantId, managedWalletId: walletId })).toBe(
      address,
    );
    const ref = { tenantId, operationId: early };
    const move = await store.awaiting(ref);
    expect(move).toMatchObject({ venue: 'venue:arch', account: address, readers: [readerId], arrival: undefined });
    if (!move) throw new Error('not awaited');
    await store.arrived(ref, move, { key: early, at: later(90), amount: 24_900_000n });
    expect(await row(early)).toMatchObject({ status: 'confirmed', txHash: null, arrivedAt: later(90) });

    // Seen in the wallet itself, its transaction is known; at an address of the book there is nothing to read.
    const seen = { tenantId, operationId: await operation(venue) };
    await store.arrived(seen, move, { key: '0xarchpaid', at: later(95), amount: 24_900_000n });
    expect(await row(seen.operationId)).toMatchObject({ txHash: '0xarchpaid' });
    const outside = await operation({ ...venue, destination: `0x${'9'.repeat(40)}` });
    expect(await store.awaiting({ tenantId, operationId: outside })).toMatchObject({ readers: [] });

    const given = { tenantId, operationId: await operation(venue) };
    await member.told();
    await store.returned(given, 'The bridge gave it back');
    await store.returned(given, 'again');
    expect(await row(given.operationId)).toMatchObject({ status: 'failed', error: 'The bridge gave it back' });
    expect(await store.awaiting(given)).toBeUndefined();
    expect((await member.told()).map((t) => t.data)).toMatchObject([{ stage: 'returned', venue: 'Arch' }]);
  });

  it('tells the members when a move arrives, with what arrived, and once when it is late', async () => {
    await member.told();
    const facts = { wallet: 'Perps', venue: 'Hyperliquid', symbol: 'USDC', network: 'Arbitrum One' };
    const withdrawal = { tenantId, operationId: await operation({}) };
    const paid = await store.awaiting(withdrawal);
    const deposit = { tenantId, operationId: await operation({ kind: 'venue-deposit', txHash: '0xd' }) };
    const credited = await store.awaiting(deposit);
    if (!paid || !credited) throw new Error('not awaited');
    await store.late(withdrawal);
    await store.late(withdrawal);
    for (const key of ['0xfirst', '0xagain']) {
      await store.arrived(withdrawal, paid, { key, at: later(300), amount: 24_000_000n });
    }
    await store.arrived(deposit, credited, { key: 'credit', at: later(400), amount: 25_000_000n });
    expect(await member.told()).toEqual(
      [
        { ...facts, direction: 'withdraw', stage: 'late', amount: '25' },
        { ...facts, direction: 'withdraw', stage: 'arrived', amount: '24' },
        { ...facts, direction: 'deposit', stage: 'arrived', amount: '25' },
      ].map((data) => ({ kind: 'agents.venue.move', data })),
    );
  });
});
