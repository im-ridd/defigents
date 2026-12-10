import { isEvmChain, parseAssetId, REWARD_SOURCES, type ChainId, type RewardClaimsProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface RewardClaimsContract {
  readonly create: AdapterFactory<RewardClaimsProvider>;
  /** Answers the recorded requests. */
  readonly fetch: FetchFn;
  /** A public address with rewards waiting. */
  readonly account: string;
  /** An address with none. */
  readonly unknown: string;
  /** The networks both were recorded for. */
  readonly chains: readonly ChainId[];
}

const DECIMAL = /^\d+(?:\.\d+)?$/;

/** A rewards distributor read by address (Fase 2 A6): exact amounts, something left on each reward. */
export function describeRewardClaimsContract(name: string, contract: RewardClaimsContract): void {
  describe(`RewardClaimsProvider contract: ${name}`, () => {
    const provider = () => contract.create(contract.fetch, new ManualClock());

    it('reads the rewards waiting, each with something left, on the networks asked', async () => {
      const rewards = await provider().rewards(contract.account, contract.chains);
      expect(REWARD_SOURCES).toContain(provider().source);
      expect(rewards.length).toBeGreaterThan(0);
      for (const reward of rewards) {
        expect(contract.chains).toContain(reward.chainId);
        expect(isEvmChain(parseAssetId(reward.assetId).chainId)).toBe(true);
        expect(reward.symbol.length).toBeGreaterThan(0);
        expect(reward.claimable.raw >= 0n && reward.pending.raw >= 0n).toBe(true);
        expect(reward.claimable.raw + reward.pending.raw).toBeGreaterThan(0n);
        expect(reward.claimable.decimals).toBe(reward.pending.decimals);
        if (reward.priceUsd !== null) expect(reward.priceUsd).toMatch(DECIMAL);
      }
    });

    it('has nothing for an address with no rewards, nor for one that is not an address', async () => {
      expect(await provider().rewards(contract.unknown, contract.chains)).toEqual([]);
      expect(await provider().rewards('not-an-address', contract.chains)).toEqual([]);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        // A failure must throw: no rewards would read as "nothing to claim".
        await expectCleanFailure(async () => {
          await contract.create(scenario.fetch, new ManualClock()).rewards(contract.account, contract.chains);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
