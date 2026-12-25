import { decimal, HYPERLIQUID, PACIFICA, type VenueAccounts, type VenueValuePoint } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { recordVenueValue, recordVenueValues, type VenueValueStore, type VenueValueTarget } from './venue-values.ts';

const ACCOUNT = '0x00000000000000000000000000000000000000aa';
const TARGET: VenueValueTarget = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  managedWalletId: '00000000-0000-4000-8000-000000000003',
  venue: HYPERLIQUID,
  network: 'mainnet',
};
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 16, 22, 40);

class MemoryValues implements VenueValueStore {
  readonly rows = new Map<number, string>();

  hasVenueValues = (): Promise<boolean> => Promise.resolve(this.rows.size > 0);

  saveVenueValues = (_target: VenueValueTarget, past: readonly VenueValuePoint[], current: VenueValuePoint) => {
    for (const p of past) if (!this.rows.has(p.at.getTime())) this.rows.set(p.at.getTime(), p.value);
    this.rows.set(current.at.getTime(), current.value);
    return Promise.resolve();
  };
}

function account(equity: string, spot: string, history: VenueValuePoint[]): VenueAccounts & { historyReads: number } {
  const fake = {
    id: 'test',
    venue: HYPERLIQUID,
    network: 'mainnet' as const,
    historyReads: 0,
    overview: () =>
      Promise.resolve({
        equity: decimal(equity),
        withdrawable: decimal('0'),
        marginUsed: decimal('0'),
        spotQuote: decimal(spot),
        positions: [],
        tradingKeys: [],
      }),
    valueHistory: () => {
      fake.historyReads += 1;
      return Promise.resolve(history);
    },
    deposits: () => Promise.resolve([]),
    submitAccountAction: () => Promise.resolve(),
  };
  return fake;
}

describe('venue account values (Agents 3-10f)', () => {
  it('stores nothing for an account never funded', async () => {
    const store = new MemoryValues();
    const accounts = account('0', '0', [{ at: new Date(NOW - 5 * HOUR), value: decimal('0') }]);
    const outcome = await recordVenueValue(TARGET, ACCOUNT, { accounts, store, clock: new ManualClock(NOW) });
    expect(outcome).toBe('empty');
    expect(store.rows.size).toBe(0);
    expect(accounts.historyReads).toBe(0);
  });

  it('fills the past from the venue at the first reading, then adds one reading per hour', async () => {
    const store = new MemoryValues();
    const history = [
      { at: new Date(NOW - 48 * HOUR), value: decimal('50') },
      { at: new Date(NOW - 2 * HOUR), value: decimal('80.5') },
      // Inside the current hour: the reading of now stands for it.
      { at: new Date(NOW - 10 * 60_000), value: decimal('81') },
    ];
    const accounts = account('70.25', '12.5', history);
    const clock = new ManualClock(NOW);
    expect(await recordVenueValue(TARGET, ACCOUNT, { accounts, store, clock })).toBe('backfilled');
    const hour = Math.floor(NOW / HOUR) * HOUR;
    expect([...store.rows]).toEqual([
      [NOW - 48 * HOUR, '50'],
      [NOW - 2 * HOUR, '80.5'],
      [hour, '82.75'],
    ]);

    clock.advance(10 * 60_000);
    expect(await recordVenueValue(TARGET, ACCOUNT, { accounts: account('71', '12.5', history), store, clock })).toBe(
      'recorded',
    );
    expect(store.rows.get(hour)).toBe('83.5');
    expect(store.rows.size).toBe(3);
    expect(accounts.historyReads).toBe(1);
  });

  it('keeps reading an account once known, even when emptied', async () => {
    const store = new MemoryValues();
    store.rows.set(NOW - HOUR, '10');
    const outcome = await recordVenueValue(TARGET, ACCOUNT, {
      accounts: account('0', '0', []),
      store,
      clock: new ManualClock(NOW),
    });
    expect(outcome).toBe('recorded');
    expect(store.rows.get(Math.floor(NOW / HOUR) * HOUR)).toBe('0');
  });

  it("values the venues whose accounts are at the address just read: Solana's is Pacifica (Agents 8-3)", async () => {
    const saved: string[] = [];
    const store: VenueValueStore = {
      hasVenueValues: () => Promise.resolve(true),
      saveVenueValues: (target, _past, current) => {
        saved.push(`${target.venue} ${current.value}`);
        return Promise.resolve();
      },
    };
    const venues = [account('70', '12', []), { ...account('15', '0', []), venue: PACIFICA }];
    const read = (namespace: string): Promise<void> =>
      recordVenueValues(
        { tenantId: TARGET.tenantId, managedWalletId: TARGET.managedWalletId, namespace, address: 'any' },
        venues,
        { store, clock: new ManualClock(NOW) },
      );
    await read('eip155');
    await read('solana');
    await read('bip122');
    expect(saved).toEqual([`${HYPERLIQUID} 82`, `${PACIFICA} 15`]);
  });
});
