import type { PoolLinkProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

export interface PoolLinkContract {
  readonly create: AdapterFactory<PoolLinkProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** Pools recorded with a deposit page. */
  readonly linked: readonly string[];
  /** A pool recorded as unknown to the provider. */
  readonly unknown: string;
}

/** Deposit pages of yield pools (ADR 0036): safe absolute https links, null for an unknown pool. */
export function describePoolLinkProviderContract(name: string, contract: PoolLinkContract): void {
  describe(`PoolLinkProvider contract: ${name}`, () => {
    it.each(contract.linked)('links pool %s to an https page', async (poolId) => {
      const url = await contract.create(replayFetch(contract.fixtures), new ManualClock()).getDepositUrl(poolId);
      expect(url).not.toBeNull();
      expect(URL.canParse(url ?? '')).toBe(true);
      expect(new URL(url ?? '').protocol).toBe('https:');
      expect(new URL(url ?? '').href).toBe(url);
    });

    it('answers null for an unknown pool', async () => {
      const provider = contract.create(replayFetch(contract.fixtures), new ManualClock());
      expect(await provider.getDepositUrl(contract.unknown)).toBeNull();
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: a null would be saved as "this pool has no page".
        await expectCleanFailure(async () => {
          await provider.getDepositUrl(contract.unknown);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
