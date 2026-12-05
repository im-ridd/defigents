import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withTenant } from '../src/context.ts';
import {
  followedWallets,
  trackedAddresses,
  trackedEvents,
  trackedPerpPositions,
  traderCandidates,
} from '../src/schema/index.ts';
import {
  recordCandidateError,
  recordPerpMoves,
  recordTrackerError,
  replaceTraderCandidates,
  saveCandidateAnalysis,
  savePerpAccount,
  savePerpCurves,
  trackedFollowed,
  type PerpMoveRecord,
  type TraderCandidateRecord,
} from '../src/smart-money.ts';
import { appDatabase, createWorkspace, expectDbRefusal, randomAddress, type Workspace } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const PROGRAM_LIMIT_EXCEEDED = '54000';
const BTC = 'venue:hyperliquid/perp:BTC';

let handle: DatabaseHandle;
let alice: Workspace;
let bob: Workspace;

beforeAll(async () => {
  handle = appDatabase();
  alice = await createWorkspace(handle.db, 'Alice smart money');
  bob = await createWorkspace(handle.db, 'Bob smart money');
});

afterAll(async () => {
  await handle.close();
});

function follow(ws: Workspace, address: string, label = 'trader') {
  return withTenant(handle.db, ws, (tx) =>
    tx.insert(followedWallets).values({ tenantId: ws.tenantId, address, label }),
  );
}

function move(ts: string, ref: string, over: Partial<PerpMoveRecord> = {}): PerpMoveRecord {
  return {
    ts: new Date(ts),
    ref,
    kind: 'open',
    asset: BTC,
    side: 'long',
    quantity: '0.5',
    price: '90000.5',
    valueUsd: '45000.25',
    positionAfter: '0.5',
    realizedPnl: '-1.2',
    fee: '1.2',
    hash: '0xabc',
    ...over,
  };
}

describe('followed wallets', () => {
  it('are seen only by their workspace and tracked globally, without who follows them', async () => {
    const shared = randomAddress();
    const own = randomAddress();
    await follow(alice, shared);
    await follow(bob, shared);
    await follow(alice, own);
    const seen = await withTenant(handle.db, bob, (tx) => tx.select().from(followedWallets));
    expect(seen.map((r) => r.address)).toEqual([shared]);
    const followed = await trackedFollowed(handle.db);
    expect(followed).toEqual(expect.arrayContaining([shared, own]));
    expect(followed.filter((a) => a === shared)).toHaveLength(1);
    const tracked = await handle.db.select().from(trackedAddresses).where(eq(trackedAddresses.address, own));
    expect(tracked).toHaveLength(1);
  });

  it('stop being read when no workspace follows them any more', async () => {
    const address = randomAddress();
    await follow(alice, address);
    await withTenant(handle.db, alice, (tx) => tx.delete(followedWallets).where(eq(followedWallets.address, address)));
    expect(await trackedFollowed(handle.db)).not.toContain(address);
  });

  it('keep their address: only the name and the note change', async () => {
    const address = randomAddress();
    await follow(alice, address);
    await withTenant(handle.db, alice, (tx) =>
      tx
        .update(followedWallets)
        .set({ label: 'renamed', note: 'swing trader' })
        .where(eq(followedWallets.address, address)),
    );
    await expectDbRefusal(
      withTenant(handle.db, alice, (tx) =>
        tx.update(followedWallets).set({ address: randomAddress() }).where(eq(followedWallets.address, address)),
      ),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('are at most 30 per workspace', async () => {
    const ws = await createWorkspace(handle.db, 'Carol smart money');
    for (let i = 0; i < 30; i++) await follow(ws, randomAddress());
    await expectDbRefusal(follow(ws, randomAddress()), /too many followed wallets/, PROGRAM_LIMIT_EXCEEDED);
  });

  it('accept 0x addresses in lower case only', async () => {
    await expectDbRefusal(follow(alice, '0xABC'), /followed_wallets_address/);
  });
});

describe('tracked data', () => {
  it('is never written directly by the application role', async () => {
    await expectDbRefusal(
      handle.db.insert(trackedAddresses).values({ address: randomAddress() }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await expectDbRefusal(
      handle.db.execute(sql`delete from tracked_events`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('replaces the open positions at every reading', async () => {
    const address = randomAddress();
    await follow(alice, address);
    const position = {
      asset: BTC,
      side: 'long' as const,
      size: '1.5',
      entryPrice: '90000',
      value: '135000.123456789012',
      unrealizedPnl: '-10',
      leverage: '5',
      liquidationPrice: null,
    };
    expect(await savePerpAccount(handle.db, address, '1000000.5', [position, { ...position, asset: 'bad' }])).toBe(1);
    expect(await savePerpAccount(handle.db, address, '999', [])).toBe(0);
    const rows = await handle.db.select().from(trackedPerpPositions).where(eq(trackedPerpPositions.address, address));
    expect(rows).toEqual([]);
    expect(await savePerpAccount(handle.db, randomAddress(), '1', [position])).toBe(0);
    await savePerpAccount(handle.db, address, '1000000.5', [position]);
    const [stored] = await handle.db
      .select()
      .from(trackedPerpPositions)
      .where(eq(trackedPerpPositions.address, address));
    expect(stored).toMatchObject({ value: '135000.123456789012', side: 'long' });
  });

  it('keeps each move once and moves the fills cursor forward only', async () => {
    const address = randomAddress();
    await follow(bob, address);
    const first = [move('2026-12-01T10:00:00Z', '1'), move('2026-12-01T11:00:00Z', '2', { kind: 'close' })];
    expect(await recordPerpMoves(handle.db, address, first, new Date('2026-12-01T11:00:00.001Z'))).toBe(2);
    expect(await recordPerpMoves(handle.db, address, first, new Date('2026-12-01T09:00:00Z'))).toBe(0);
    expect(
      await recordPerpMoves(
        handle.db,
        address,
        [move('2026-12-01T12:00:00Z', '3', { asset: 'eip155:1/slip44:60' })],
        null,
      ),
    ).toBe(0);
    const [state] = await handle.db.select().from(trackedAddresses).where(eq(trackedAddresses.address, address));
    expect(state?.fillsCursor?.toISOString()).toBe('2026-12-01T11:00:00.001Z');
    const events = await handle.db
      .select()
      .from(trackedEvents)
      .where(eq(trackedEvents.address, address))
      .orderBy(trackedEvents.ts);
    expect(events.map((e) => [e.ref, e.kind, e.source, e.price])).toEqual([
      ['1', 'open', 'venue:hyperliquid', '90000.5'],
      ['2', 'close', 'venue:hyperliquid', '90000.5'],
    ]);
  });

  it('keeps the curves and the last error until the next good reading', async () => {
    const address = randomAddress();
    await follow(alice, address);
    await savePerpCurves(handle.db, address, { week: [[1, '100', '0']] }, '12.5', null);
    await recordTrackerError(handle.db, address, 'x'.repeat(600));
    let [state] = await handle.db.select().from(trackedAddresses).where(eq(trackedAddresses.address, address));
    expect(state).toMatchObject({ perpPnlWeek: '12.5', perpPnlMonth: null, perpCurves: { week: [[1, '100', '0']] } });
    expect(state?.perpError).toHaveLength(500);
    await savePerpAccount(handle.db, address, '100', []);
    [state] = await handle.db.select().from(trackedAddresses).where(eq(trackedAddresses.address, address));
    expect(state?.perpError).toBeNull();
  });
});

function candidate(address: string, over: Partial<TraderCandidateRecord> = {}): TraderCandidateRecord {
  return {
    address,
    displayName: null,
    accountValue: '50000',
    pnlDay: '1',
    roiDay: '0.001',
    pnlWeek: '2',
    roiWeek: '0.002',
    pnlMonth: '3',
    roiMonth: '0.003',
    volumeMonth: '1000000',
    pnlAllTime: '4',
    roiAllTime: '0.004',
    volumeAllTime: '9000000',
    analysisRank: 0,
    ...over,
  };
}

describe('trader candidates', () => {
  it('are replaced every day, keeping the analysis of those still listed', async () => {
    const [a, b, c] = [randomAddress(), randomAddress(), randomAddress()];
    expect(await replaceTraderCandidates(handle.db, [candidate(a), candidate(b, { analysisRank: null })])).toBe(2);
    await saveCandidateAnalysis(handle.db, a, {
      positiveFortnights: 4,
      fortnights: 6,
      return30d: '0.12',
      return90d: null,
      maxDrawdown: '0.05',
      direction: 'long',
      leverage: '2.5',
      openPositions: 3,
      style: 'swing',
      fillsPerDay: '4.28',
      medianHoldHours: '30.5',
      makerShare: '0.1',
    });
    await recordCandidateError(handle.db, b, 'timeout');
    expect(
      await replaceTraderCandidates(handle.db, [candidate(a, { pnlMonth: '30', displayName: 'Whale' }), candidate(c)]),
    ).toBe(2);
    const rows = await handle.db.select().from(traderCandidates);
    const byAddress = new Map(rows.map((r) => [r.address, r]));
    expect(byAddress.has(b)).toBe(false);
    expect(byAddress.get(a)).toMatchObject({
      pnlMonth: '30',
      displayName: 'Whale',
      positiveFortnights: 4,
      style: 'swing',
      return90d: null,
    });
    expect(byAddress.get(c)?.analyzedAt).toBeNull();
  });

  it('are kept when the new list is empty', async () => {
    const address = randomAddress();
    await replaceTraderCandidates(handle.db, [candidate(address)]);
    expect(await replaceTraderCandidates(handle.db, [])).toBe(0);
    const rows = await handle.db.select().from(traderCandidates).where(eq(traderCandidates.address, address));
    expect(rows).toHaveLength(1);
  });

  it('refuse an unknown style', async () => {
    const address = randomAddress();
    await replaceTraderCandidates(handle.db, [candidate(address)]);
    await expectDbRefusal(
      handle.db.execute(sql`select app.save_candidate_analysis(${address}, '{"style":"wizard"}'::jsonb)`),
      /trader_candidates_style/,
    );
  });
});
