import {
  ARCH,
  ARCH_ROUTES,
  HYPERLIQUID,
  HYPERLIQUID_DEPOSITS,
  IMPERIAL,
  PACIFICA,
  PACIFICA_DEPOSITS,
  decimal,
  type ArchWithdrawalState,
  type VenueAccounts,
  type VenueArrival,
  type VenueCredit,
  type VenueNetwork,
} from '@defigents/core';
import type { LookAtWalletData, LookAtWalletResult, TrackTransferData } from '@defigents/jobs';
import { describe, expect, it } from 'vitest';
import { arrivalDelay, trackArrival, type AwaitedOperation, type VenueArrivalDeps } from './venue-arrivals.ts';

const TENANT = '00000000-0000-4000-8000-000000000001';
const OPERATION = '00000000-0000-4000-8000-000000000002';
const READER = '00000000-0000-4000-8000-000000000003';
const ACCOUNT = '0x0000000000000000000000000000000000000001';
const SENT = new Date('2026-12-25T18:00:00Z');
const later = (seconds: number): Date => new Date(SENT.getTime() + seconds * 1000);
const round = (n: number): TrackTransferData => ({ tenantId: TENANT, operationId: OPERATION, round: n });

const { mainnet: ARBITRUM_USDC } = HYPERLIQUID_DEPOSITS;
const { mainnet: SOLANA_USDC } = PACIFICA_DEPOSITS;
if (!SOLANA_USDC) throw new Error('Pacifica takes no deposits');

function move(over: Partial<AwaitedOperation> = {}): AwaitedOperation {
  return {
    kind: 'venue-deposit',
    venue: HYPERLIQUID,
    chain: ARBITRUM_USDC.chain,
    asset: ARBITRUM_USDC.asset,
    amount: 25_000_000n,
    sentAt: SENT,
    account: ACCOUNT,
    readers: [READER],
    claimed: new Set(),
    ...over,
  };
}

/** A venue with these credits, counting who asks. */
function venue(id: VenueAccounts['venue'], network: VenueNetwork, credits: VenueCredit[] | Error) {
  const asked: { account: string; since: Date }[] = [];
  const accounts: VenueAccounts = {
    id: `${id}-${network}`,
    venue: id,
    network,
    overview: () => Promise.reject(new Error('not expected')),
    valueHistory: () => Promise.reject(new Error('not expected')),
    submitAccountAction: () => Promise.reject(new Error('not expected')),
    deposits: (account, since) => {
      asked.push({ account, since });
      return credits instanceof Error ? Promise.reject(credits) : Promise.resolve(credits);
    },
  };
  return { accounts, asked };
}

function setup(
  awaited: AwaitedOperation | undefined,
  world: {
    venues?: readonly VenueAccounts[];
    received?: VenueArrival[];
    changed?: boolean | Error;
    historyWaits?: boolean;
    bridge?: ArchWithdrawalState;
  } = {},
) {
  const arrived: VenueArrival[] = [];
  const late: string[] = [];
  const returned: string[] = [];
  const asked: { account: string; nonce: bigint }[] = [];
  const looks: LookAtWalletData[] = [];
  const scheduled: { data: TrackTransferData; delay: number }[] = [];
  const read: { walletId: string; chain: string }[] = [];
  const answer: LookAtWalletResult = { holdings: 'h', pricedAt: null, changed: world.changed === true, read: 1 };
  const deps: VenueArrivalDeps = {
    venueAccounts: world.venues ?? [],
    arch: {
      withdrawal: (account, nonce) => {
        asked.push({ account, nonce });
        return world.bridge === undefined ? Promise.reject(new Error('not expected')) : Promise.resolve(world.bridge);
      },
    },
    moves: {
      awaiting: () => Promise.resolve(awaited),
      received: () => Promise.resolve(world.received ?? []),
      arrived: (_ref, _move, arrival) => {
        arrived.push(arrival);
        return Promise.resolve();
      },
      returned: (_ref, reason) => {
        returned.push(reason);
        return Promise.resolve();
      },
      late: ({ operationId }) => {
        late.push(operationId);
        return Promise.resolve();
      },
    },
    liveWallets: {
      look: (data) => {
        looks.push(data as LookAtWalletData);
        return world.changed instanceof Error ? Promise.reject(world.changed) : Promise.resolve(answer);
      },
    },
    readHistoryNow: ({ walletId }, chain) => {
      read.push({ walletId, chain });
      return Promise.resolve(world.historyWaits === true);
    },
    scheduleArrival: (data, delay) => {
      scheduled.push({ data, delay });
      return Promise.resolve();
    },
  };
  return { deps, arrived, late, returned, asked, looks, scheduled, read };
}

describe('a deposit to a venue', () => {
  it('arrives when the venue of its chain credits it, and the wallet is read again', async () => {
    const credits = [
      { at: later(-3600), amount: decimal('25') },
      { at: later(70), amount: decimal('25') },
    ];
    const testnet = venue(HYPERLIQUID, 'testnet', []);
    const other = venue(PACIFICA, 'mainnet', []);
    const mainnet = venue(HYPERLIQUID, 'mainnet', credits);
    const t = setup(move(), { venues: [testnet.accounts, other.accounts, mainnet.accounts] });
    expect(await trackArrival(t.deps, round(2))).toBe('arrived');
    expect(t.arrived).toEqual([{ key: later(70).toISOString(), at: later(70), amount: 25_000_000n }]);
    expect(mainnet.asked).toEqual([{ account: ACCOUNT, since: later(-10) }]);
    expect([...testnet.asked, ...other.asked]).toEqual([]);
    expect(t.looks).toEqual([{ tenantId: TENANT, walletIds: [READER], full: true }]);
    expect(t.scheduled).toEqual([]);
  });

  it('arrives also when the venue tells its moment in whole seconds, just before ours', async () => {
    // Imperial, 2026-12-26: sent at 22:57:09.776, credited at 22:57:09.
    const sentAt = new Date(SENT.getTime() + 776);
    const asked = venue(IMPERIAL, 'mainnet', []);
    const accounts: VenueAccounts = {
      ...asked.accounts,
      deposits: (_account, since) =>
        Promise.resolve([{ at: SENT, amount: decimal('25') }].filter((c) => c.at >= since)),
    };
    const t = setup(move({ venue: IMPERIAL, chain: SOLANA_USDC.chain, sentAt }), { venues: [accounts] });
    expect(await trackArrival(t.deps, round(0))).toBe('arrived');
  });

  it('is over with the transaction of the wallet where that one moves the money', async () => {
    const imperial = venue(IMPERIAL, 'mainnet', new Error('not expected'));
    const arrival = { key: 'signature', at: later(5), amount: 25_000_000n };
    for (const kind of ['venue-deposit', 'venue-withdraw'] as const) {
      const t = setup(move({ kind, venue: IMPERIAL, arrival }), { venues: [imperial.accounts] });
      expect(await trackArrival(t.deps, round(0))).toBe('arrived');
      expect(t.arrived).toEqual([arrival]);
      expect(t.looks).toEqual([{ tenantId: TENANT, walletIds: [READER], full: true }]);
    }
    expect(imperial.asked).toEqual([]);
  });

  it('is looked for again later while it is not credited, or while the venue does not answer', async () => {
    const claimed = new Set([later(70).toISOString()]);
    const credits = [{ at: later(70), amount: decimal('25') }];
    for (const answer of [[], new Error('HTTP 503')]) {
      const t = setup(move(), { venues: [venue(HYPERLIQUID, 'mainnet', answer).accounts] });
      expect(await trackArrival(t.deps, round(0))).toBe('awaited');
      expect(t.scheduled).toEqual([{ data: round(1), delay: 8000 }]);
    }
    // The credit of an earlier deposit of the same amount.
    const t = setup(move({ claimed }), { venues: [venue(HYPERLIQUID, 'mainnet', credits).accounts] });
    expect(await trackArrival(t.deps, round(0))).toBe('awaited');
  });

  it('is told as late once, after twenty minutes of looks', async () => {
    const lateAt = async (n: number): Promise<string[]> => {
      const t = setup(move(), { venues: [venue(HYPERLIQUID, 'mainnet', []).accounts] });
      expect(await trackArrival(t.deps, round(n))).toBe('awaited');
      return t.late;
    };
    expect(await lateAt(58)).toEqual([]);
    expect(await lateAt(59)).toEqual([OPERATION]);
    expect(await lateAt(60)).toEqual([]);
  });

  it('on Solana goes to the exchange it was for, not to the other one there', async () => {
    const imperial = venue(IMPERIAL, 'mainnet', []);
    const pacifica = venue(PACIFICA, 'mainnet', [{ at: later(5), amount: decimal('25') }]);
    const t = setup(move({ venue: PACIFICA, chain: SOLANA_USDC.chain, asset: SOLANA_USDC.asset }), {
      venues: [venue(HYPERLIQUID, 'mainnet', []).accounts, imperial.accounts, pacifica.accounts],
    });
    expect(await trackArrival(t.deps, round(0))).toBe('arrived');
    expect([imperial.asked, pacifica.asked].map((a) => a.length)).toEqual([0, 1]);
  });
});

describe('a withdrawal from a venue', () => {
  const withdrawal = move({ kind: 'venue-withdraw' });

  it('arrives with the payment found in the history of the wallet, less what the venue keeps', async () => {
    const received = [
      { key: '0xsmall', at: later(100), amount: 3_000_000n },
      { key: '0xpaid', at: later(260), amount: 24_000_000n },
    ];
    const t = setup(withdrawal, { received });
    expect(await trackArrival(t.deps, round(9))).toBe('arrived');
    expect(t.arrived.map((a) => a.key)).toEqual(['0xpaid']);
    // Read whole: the money is no longer in the account of the venue.
    expect(t.looks).toEqual([{ tenantId: TENANT, walletIds: [READER], full: true }]);
  });

  it('looks at the wallet when nothing is stored yet, and again soon once its balance moved', async () => {
    const still = setup(withdrawal);
    expect(await trackArrival(still.deps, round(3))).toBe('awaited');
    expect(still.looks).toEqual([{ tenantId: TENANT, walletIds: [READER], full: false }]);
    expect(still.scheduled).toEqual([{ data: round(4), delay: 20_000 }]);
    const moved = setup(withdrawal, { changed: true });
    await trackArrival(moved.deps, round(3));
    expect(moved.scheduled).toEqual([{ data: round(4), delay: 6000 }]);
    // The page saw the balance first: its history waits a minute, and is read now instead.
    const seen = setup(withdrawal, { historyWaits: true });
    await trackArrival(seen.deps, round(3));
    expect(seen.read).toEqual([{ walletId: READER, chain: ARBITRUM_USDC.chain }]);
    expect(seen.scheduled).toEqual([{ data: round(4), delay: 6000 }]);
    const down = setup(withdrawal, { changed: new Error('rpc') });
    expect(await trackArrival(down.deps, round(3))).toBe('awaited');
    expect(down.scheduled).toHaveLength(1);
  });

  it('waits for the hourly rounds when the wallet is not read here', async () => {
    const t = setup(move({ kind: 'venue-withdraw', readers: [] }));
    expect(await trackArrival(t.deps, round(0))).toBe('awaited');
    expect(t.looks).toEqual([]);
  });
});

describe('a move with Arch', () => {
  const KEY = 'ab'.repeat(32);
  const base = ARCH_ROUTES[1];
  if (!base) throw new Error('no route');
  const there = (over: Partial<AwaitedOperation> = {}): AwaitedOperation =>
    move({ venue: ARCH, chain: base.chain, asset: base.asset, account: KEY, ...over });
  const leaving = (sentAt: Date) => there({ kind: 'venue-withdraw', sentAt });

  it('is credited from any of its networks', async () => {
    const arch = venue(ARCH, 'mainnet', [{ at: later(70), amount: decimal('25') }]);
    const t = setup(there(), { venues: [venue(HYPERLIQUID, 'mainnet', []).accounts, arch.accounts] });
    expect(await trackArrival(t.deps, round(1))).toBe('arrived');
    expect(arch.asked).toEqual([{ account: KEY, since: later(-10) }]);
  });

  it('is paid when the bridge says so, less its fee, and the wallet is read again', async () => {
    const t = setup(leaving(new Date()), { bridge: 'paid' });
    expect(await trackArrival(t.deps, round(0))).toBe('arrived');
    expect(t.arrived.map((a) => a.amount)).toEqual([24_900_000n]);
    // The number of the withdrawal is made from the id of the operation.
    expect(t.asked).toEqual([{ account: KEY, nonce: 2n }]);
    expect(t.looks.map((l) => l.full)).toEqual([false, true]);
  });

  it('is over as soon as the wallet has it, long before the bridge says so', async () => {
    const sentAt = new Date();
    const payment = { key: '0xpaid', at: new Date(sentAt.getTime() + 30_000), amount: 24_900_000n };
    const t = setup(leaving(sentAt), { bridge: 'pending', received: [payment] });
    expect(await trackArrival(t.deps, round(1))).toBe('arrived');
    expect(t.arrived).toEqual([payment]);
  });

  it('is not late before the bridge usually speaks', async () => {
    const outside = { ...leaving(new Date()), readers: [] };
    const t = setup(outside, { bridge: 'pending' });
    await trackArrival(t.deps, round(59));
    expect(t.late).toHaveLength(0);
    await trackArrival(t.deps, round(61));
    expect(t.late).toHaveLength(1);
  });

  it('is waited for while pending, and ends when it was given back or never got there', async () => {
    for (const bridge of ['pending', 'missing'] as const) {
      const t = setup(leaving(new Date()), { bridge });
      expect(await trackArrival(t.deps, round(0))).toBe('awaited');
      expect(t.scheduled).toHaveLength(1);
    }
    for (const bridge of ['returned', 'missing'] as const) {
      const t = setup(leaving(SENT), { bridge });
      // Sent two days ago for the clock of the test.
      expect(await trackArrival(t.deps, round(0))).toBe('returned');
      expect(t.returned).toHaveLength(1);
      expect([...t.scheduled, ...t.arrived]).toEqual([]);
    }
  });
});

describe('the rounds', () => {
  it('come close together for twenty minutes, then rarely, and end after about four hours', async () => {
    expect([1, 2, 59, 60].map(arrivalDelay)).toEqual([8000, 20_000, 20_000, 300_000]);
    const last = setup(move({ kind: 'venue-withdraw' }));
    expect(await trackArrival(last.deps, round(104))).toBe('awaited');
    expect(last.scheduled).toEqual([]);
  });

  it('stop once the move arrived, or when nothing left', async () => {
    const t = setup(undefined);
    expect(await trackArrival(t.deps, round(1))).toBeUndefined();
    expect([...t.scheduled, ...t.looks]).toEqual([]);
  });

  it('record an arrival even when the wallet cannot be read again', async () => {
    const received = [{ key: '0xpaid', at: later(260), amount: 24_000_000n }];
    const t = setup(move({ kind: 'venue-withdraw' }), { received, changed: new Error('rpc') });
    expect(await trackArrival(t.deps, round(1))).toBe('arrived');
    expect(t.arrived).toHaveLength(1);
  });
});
