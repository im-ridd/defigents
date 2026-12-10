import { AIRDROP_VENUES, type VenueActivityProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface VenueActivityContract {
  readonly create: AdapterFactory<VenueActivityProvider>;
  /** Answers the recorded requests. */
  readonly fetch: FetchFn;
  /** A public account with more than one page of fills. */
  readonly account: string;
  /** The `through` its second page was recorded for. */
  readonly through: Date;
  /** An address the venue has no account for. */
  readonly unknown: string;
}

const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/** A perp venue read by address (Fase 2 A5): exact amounts, newest first, pages that go back in time. */
export function describeVenueActivityContract(name: string, contract: VenueActivityContract): void {
  describe(`VenueActivityProvider contract: ${name}`, () => {
    const venue = () => contract.create(contract.fetch, new ManualClock());

    it('reads the newest fills, newest first, with exact amounts', async () => {
      const page = await venue().fills(contract.account);
      expect(AIRDROP_VENUES).toContain(venue().venue);
      expect(page.fills.length).toBeGreaterThan(0);
      expect(page.more).toBe(true);
      const times = page.fills.map((f) => f.at.getTime());
      expect(times).toEqual(times.toSorted((a, b) => b - a));
      expect(new Set(page.fills.map((f) => f.id)).size).toBe(page.fills.length);
      for (const fill of page.fills) {
        expect(fill.notionalUsd).toMatch(DECIMAL);
        expect(fill.notionalUsd.startsWith('-')).toBe(false);
        expect(fill.feeUsd).toMatch(DECIMAL);
        expect(fill.pnlUsd).toMatch(DECIMAL);
      }
    });

    it('reads an older page, only fills at or before the time asked', async () => {
      const page = await venue().fills(contract.account, contract.through);
      expect(page.fills.length).toBeGreaterThan(0);
      expect(page.fills.every((f) => f.at.getTime() <= contract.through.getTime())).toBe(true);
    });

    it('reads the account equity and PnL', async () => {
      const account = await venue().account(contract.account);
      expect(account?.equityUsd).toMatch(DECIMAL);
      expect(account?.pnlUsd).toMatch(DECIMAL);
    });

    it('has no account nor fills for an address it does not know', async () => {
      expect(await venue().account(contract.unknown)).toBeNull();
      expect(await venue().fills(contract.unknown)).toEqual({ fills: [], more: false });
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        // A failure must throw: no fills would read as "nothing traded" and no account as "never used".
        // A provider each, so that the first failures do not open the circuit for the second call.
        await expectCleanFailure(async () => {
          await contract.create(scenario.fetch, new ManualClock()).fills(contract.account);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
        await expectCleanFailure(async () => {
          await contract.create(scenario.fetch, new ManualClock()).account(contract.account);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
