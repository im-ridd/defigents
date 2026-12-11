import { AIRDROP_POINT_SOURCES, type AirdropPointsProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface AirdropPointsContract {
  readonly create: AdapterFactory<AirdropPointsProvider>;
  /** Answers the recorded requests. */
  readonly fetch: FetchFn;
  /** A public address with points in the program. */
  readonly account: string;
  /** An address the program has no points for. */
  readonly unknown: string;
}

const DECIMAL = /^\d+(?:\.\d+)?$/;

/** A points program read by address (Fase 2 A10): exact, non-negative points, or null when it has none. */
export function describeAirdropPointsContract(name: string, contract: AirdropPointsContract): void {
  describe(`AirdropPointsProvider contract: ${name}`, () => {
    const program = () => contract.create(contract.fetch, new ManualClock());

    it("reads a wallet's points, exact and not negative", async () => {
      expect(AIRDROP_POINT_SOURCES).toContain(program().source);
      const reading = await program().points(contract.account);
      expect(reading?.points).toMatch(DECIMAL);
      expect(Number(reading?.points)).toBeGreaterThan(0);
    });

    it('has no points for an address it does not know', async () => {
      expect(await program().points(contract.unknown)).toBeNull();
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        // A failure must throw: null would read as "no points" and hide a reading that failed.
        await expectCleanFailure(async () => {
          await contract.create(scenario.fetch, new ManualClock()).points(contract.account);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
