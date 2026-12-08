import {
  compareDecimals,
  CURVE_WINDOWS,
  decimal,
  parseAssetId,
  type ChainId,
  type PerpAccountReader,
  type SmartTraderListProvider,
  type TraderAddress,
  type TraderLeaderboardProvider,
  type VaultListProvider,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suites of the smart money section (ADR 0032). */

const ZERO = decimal('0');
const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

function expectPerpOf(venue: ChainId, asset: string): void {
  const parts = parseAssetId(asset);
  expect(parts.chainId).toBe(venue);
  expect(parts.assetNamespace).toBe('perp');
}

export interface PerpAccountContract {
  readonly create: AdapterFactory<PerpAccountReader>;
  readonly fixtures: readonly RecordedExchange[];
  readonly address: TraderAddress;
  /** The `since` of the recorded fills request. */
  readonly since: Date;
}

/** A trader's perp account: positions, fills from a date and curves, all of the venue, all valid. */
export function describePerpAccountReaderContract(name: string, contract: PerpAccountContract): void {
  describe(`PerpAccountReader contract: ${name}`, () => {
    const reader = (): PerpAccountReader => contract.create(replayFetch(contract.fixtures), new ManualClock());

    it('reads the account value and open positions, with positive sizes', async () => {
      const provider = reader();
      const account = await provider.account(contract.address);
      expect(account.venue).toBe(provider.venue);
      expect(account.address).toBe(contract.address);
      expect(account.accountValue).toMatch(DECIMAL);
      for (const position of account.positions) {
        expectPerpOf(provider.venue, position.asset);
        expect(compareDecimals(position.size, ZERO)).toBeGreaterThan(0);
        expect(['long', 'short']).toContain(position.side);
        expect(position.value).toMatch(DECIMAL);
        expect(position.unrealizedPnl).toMatch(DECIMAL);
      }
    });

    it('reads perp fills from the date asked, oldest first, with positive size and price', async () => {
      const provider = reader();
      const page = await provider.fills(contract.address, contract.since);
      expect(page.fills.length).toBeGreaterThan(0);
      for (const [i, fill] of page.fills.entries()) {
        expectPerpOf(provider.venue, fill.asset);
        expect(fill.time.getTime()).toBeGreaterThanOrEqual(contract.since.getTime());
        if (i > 0) expect(fill.time.getTime()).toBeGreaterThanOrEqual(page.fills[i - 1]?.time.getTime() ?? 0);
        expect(compareDecimals(fill.size, ZERO)).toBeGreaterThan(0);
        expect(compareDecimals(fill.price, ZERO)).toBeGreaterThan(0);
        expect(fill.startPosition).toMatch(DECIMAL);
        expect(fill.orderId.length).toBeGreaterThan(0);
      }
    });

    it('reads the account curves of every window, in time order', async () => {
      const curves = await reader().curves(contract.address);
      expect(curves.allTime.length).toBeGreaterThan(0);
      for (const window of CURVE_WINDOWS) {
        const points = curves[window];
        for (const [i, point] of points.entries()) {
          expect(point.accountValue).toMatch(DECIMAL);
          expect(point.pnl).toMatch(DECIMAL);
          if (i > 0) expect(point.time.getTime()).toBeGreaterThanOrEqual(points[i - 1]?.time.getTime() ?? 0);
        }
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          await provider.account(contract.address);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface LeaderboardContract {
  readonly create: AdapterFactory<TraderLeaderboardProvider>;
  readonly fixtures: readonly RecordedExchange[];
}

/** The venue's ranking: unique lower-case addresses, every window, decimal values. */
export function describeTraderLeaderboardContract(name: string, contract: LeaderboardContract): void {
  describe(`TraderLeaderboardProvider contract: ${name}`, () => {
    it('lists traders once each, with every window', async () => {
      const entries = await contract.create(replayFetch(contract.fixtures), new ManualClock()).leaderboard();
      expect(entries.length).toBeGreaterThan(0);
      expect(new Set(entries.map((e) => e.address)).size).toBe(entries.length);
      for (const entry of entries) {
        expect(entry.address).toMatch(ADDRESS);
        expect(entry.accountValue).toMatch(DECIMAL);
        for (const window of CURVE_WINDOWS) {
          expect(entry.windows[window].pnl).toMatch(DECIMAL);
          expect(entry.windows[window].roi).toMatch(DECIMAL);
          expect(entry.windows[window].volume).toMatch(DECIMAL);
        }
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const entries = await provider.leaderboard();
          return { failedCount: entries.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface SmartTraderListContract {
  readonly create: AdapterFactory<SmartTraderListProvider>;
  readonly fixtures: readonly RecordedExchange[];
}

/** A provider's smart money list: lower-case addresses, a known scope, the PnL as a decimal. */
export function describeSmartTraderListContract(name: string, contract: SmartTraderListContract): void {
  describe(`SmartTraderListProvider contract: ${name}`, () => {
    it('lists traders with an address, a scope and their PnL', async () => {
      const traders = await contract.create(replayFetch(contract.fixtures), new ManualClock()).smartTraders();
      expect(traders.length).toBeGreaterThan(0);
      for (const trader of traders) {
        expect(trader.address).toMatch(ADDRESS);
        expect(['hyperliquid', 'evm']).toContain(trader.scope);
        expect(trader.pnl).toMatch(DECIMAL);
        if (trader.roi !== undefined) expect(trader.roi).toMatch(DECIMAL);
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const traders = await provider.smartTraders();
          return { failedCount: traders.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface VaultListContract {
  readonly create: AdapterFactory<VaultListProvider>;
  readonly fixtures: readonly RecordedExchange[];
}

/** The venue's vaults: unique lower-case addresses, a name, a leader, deposits and return as decimals. */
export function describeVaultListContract(name: string, contract: VaultListContract): void {
  describe(`VaultListProvider contract: ${name}`, () => {
    it('lists vaults once each, with a name, a leader and their numbers', async () => {
      const vaults = await contract.create(replayFetch(contract.fixtures), new ManualClock()).vaults();
      expect(vaults.length).toBeGreaterThan(0);
      expect(new Set(vaults.map((v) => v.address)).size).toBe(vaults.length);
      for (const vault of vaults) {
        expect(vault.address).toMatch(ADDRESS);
        expect(vault.leader).toMatch(ADDRESS);
        expect(vault.name.trim()).not.toBe('');
        expect(vault.tvl).toMatch(DECIMAL);
        expect(compareDecimals(vault.tvl, ZERO)).toBeGreaterThanOrEqual(0);
        expect(vault.apr).toMatch(DECIMAL);
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const vaults = await provider.vaults();
          return { failedCount: vaults.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
