import { randomUUID } from 'node:crypto';
import {
  decimal,
  HYPERLIQUID,
  perpAssetId,
  perpMoves,
  traderAddress,
  type PerpCurves,
  type TraderAddress,
} from '@defigents/core';
import {
  createDatabase,
  replaceSmartMoneyList,
  schema,
  withTenant,
  type DatabaseHandle,
  type TraderCandidateRecord,
} from '@defigents/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PostgresSmartMoneyStore } from '../src/smart-money-store.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');

let handle: DatabaseHandle;
let store: PostgresSmartMoneyStore;

function randomTrader(): TraderAddress {
  return traderAddress(`0x${randomUUID().replaceAll('-', '')}${'0'.repeat(8)}`);
}

async function follow(address: TraderAddress): Promise<void> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  await withTenant(handle.db, { tenantId, userId }, async (tx) => {
    await tx.insert(schema.tenants).values({ id: tenantId, name: 'smart money test' });
    await tx.insert(schema.users).values({ id: userId, displayName: 'smart money test' });
    await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
    await tx.insert(schema.followedWallets).values({ tenantId, address, label: 'trader' });
  });
}

beforeAll(() => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresSmartMoneyStore(handle.db);
});

afterAll(async () => {
  await handle.close();
});

describe('PostgresSmartMoneyStore', () => {
  it('lists the followed addresses with their fills cursor, and stores their moves', async () => {
    const address = randomTrader();
    await follow(address);
    expect(await store.followed()).toContainEqual({ address, fillsCursor: null });
    const fill = {
      asset: BTC,
      time: new Date('2026-12-05T10:00:00Z'),
      side: 'sell' as const,
      size: decimal('0.25'),
      price: decimal('91000.5'),
      startPosition: decimal('0.25'),
      closedPnl: decimal('120.5'),
      fee: decimal('0.5'),
      orderId: '42',
      hash: '0xabc',
      taker: false,
    };
    const cursor = new Date('2026-12-05T10:00:00.001Z');
    expect(await store.saveMoves(address, perpMoves([fill]), cursor)).toBe(1);
    expect(await store.followed()).toContainEqual({ address, fillsCursor: cursor });
    const [event] = await handle.db
      .select()
      .from(schema.trackedEvents)
      .where(eq(schema.trackedEvents.address, address));
    expect(event).toMatchObject({
      kind: 'close',
      side: 'long',
      quantity: '0.25',
      price: '91000.5',
      valueUsd: '22750.125',
      realizedPnl: '120',
      positionAfter: '0',
    });
  });

  it('stores the account and its curves with the PnL of the week and the month', async () => {
    const address = randomTrader();
    await follow(address);
    await store.saveAccount({
      venue: HYPERLIQUID,
      address,
      accountValue: decimal('250000.75'),
      positions: [
        {
          asset: BTC,
          side: 'short',
          size: decimal('1'),
          entryPrice: undefined,
          value: decimal('91000'),
          unrealizedPnl: decimal('-5'),
          leverage: 10,
          liquidationPrice: decimal('120000'),
        },
      ],
      provenance: { source: 'test', fetchedAt: new Date() },
    });
    const point = (pnl: string) => ({ time: new Date(1_000), accountValue: decimal('250000.75'), pnl: decimal(pnl) });
    const curves: PerpCurves = { day: [], week: [point('0'), point('12.5')], month: [point('-40')], allTime: [] };
    await store.saveCurves(address, curves);
    const [state] = await handle.db
      .select()
      .from(schema.trackedAddresses)
      .where(eq(schema.trackedAddresses.address, address));
    expect(state).toMatchObject({
      perpAccountValue: '250000.75',
      perpPnlWeek: '12.5',
      perpPnlMonth: '-40',
      perpCurves: {
        day: [],
        week: [
          [1000, '250000.75', '0'],
          [1000, '250000.75', '12.5'],
        ],
      },
    });
    const positions = await handle.db
      .select()
      .from(schema.trackedPerpPositions)
      .where(eq(schema.trackedPerpPositions.address, address));
    expect(positions).toMatchObject([{ side: 'short', leverage: '10', entryPrice: null }]);
  });

  it('gives the candidates never analysed first, then the oldest analyses, in rank order', async () => {
    const [a, b, c, d] = [randomTrader(), randomTrader(), randomTrader(), randomTrader()];
    const candidate = (address: TraderAddress, rank: number | null): TraderCandidateRecord => ({
      address,
      displayName: null,
      accountValue: '50000',
      pnlDay: '0',
      roiDay: '0',
      pnlWeek: '0',
      roiWeek: '0',
      pnlMonth: '0',
      roiMonth: '0',
      volumeMonth: '1',
      pnlAllTime: '0',
      roiAllTime: '0',
      volumeAllTime: '1',
      analysisRank: rank,
      vault: null,
    });
    await store.replaceCandidates([candidate(a, 0), candidate(b, 1), candidate(c, 2), candidate(d, null)]);
    await store.recordAnalysisError(a, 'timeout');
    expect(await store.candidatesToAnalyze(10, new Date(Date.now() - 60_000))).toEqual([b, c]);
    expect(await store.candidatesToAnalyze(10, new Date(Date.now() + 60_000))).toEqual([b, c, a]);
  });
});

describe('labelled traders', () => {
  it("lists the Hyperliquid traders of the providers' lists, in their order, never EVM wallets", async () => {
    const [first, second, evm] = [randomTrader(), randomTrader(), randomTrader()];
    const row = (address: string, scope: 'hyperliquid' | 'evm', rank: number) => ({
      scope,
      address,
      label: null,
      pnlUsd: '1',
      roi: null,
      trades: null,
      rank,
    });
    const source = `test-${randomUUID()}`;
    await replaceSmartMoneyList(handle.db, source, [
      row(second, 'hyperliquid', 1),
      row(first, 'hyperliquid', 0),
      row(evm, 'evm', 0),
    ]);
    const labelled = await store.labelledTraders();
    expect(labelled.filter((a) => [first, second, evm].includes(a))).toEqual([first, second]);
  });
});
