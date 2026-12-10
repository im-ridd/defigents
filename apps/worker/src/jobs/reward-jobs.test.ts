import {
  amount,
  assetId,
  evmChainId,
  type ChainId,
  type ClaimableReward,
  type RewardClaimsProvider,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { refreshRewards, type RewardStore, type RewardTarget } from './reward-jobs.ts';

const ETHEREUM = evmChainId(1);
const reward: ClaimableReward = {
  chainId: ETHEREUM,
  assetId: assetId(ETHEREUM, 'erc20', '0xb755506531786c8ac63b756bab1ac387bacb0c04'),
  symbol: 'ZARP',
  claimable: amount(5n, 0),
  pending: amount(0n, 0),
  priceUsd: null,
};

const target = (walletId: string, address: string): RewardTarget => ({ tenantId: 't1', walletId, address });

/** A distributor that pays `reward` to every address but the failing ones. */
class FakeRewards implements RewardClaimsProvider {
  readonly id = 'fake';
  readonly source = 'merkl';
  readonly asked: { address: string; chains: readonly ChainId[] }[] = [];
  readonly #failing: ReadonlySet<string>;

  constructor(failing: readonly string[] = []) {
    this.#failing = new Set(failing);
  }

  rewards(address: string, chains: readonly ChainId[]): Promise<readonly ClaimableReward[]> {
    this.asked.push({ address, chains });
    return this.#failing.has(address) ? Promise.reject(new Error('down')) : Promise.resolve([reward]);
  }
}

class MemoryStore implements RewardStore {
  readonly saved = new Map<string, readonly ClaimableReward[]>();
  readonly #targets: RewardTarget[];

  constructor(targets: RewardTarget[]) {
    this.#targets = targets;
  }

  targets(): Promise<RewardTarget[]> {
    return Promise.resolve(this.#targets);
  }

  save(t: RewardTarget, source: string, rewards: readonly ClaimableReward[]): Promise<void> {
    this.saved.set(`${t.walletId}/${source}`, rewards);
    return Promise.resolve();
  }
}

describe('refreshRewards', () => {
  it('reads every EVM wallet on our networks and replaces what it has waiting', async () => {
    const provider = new FakeRewards();
    const store = new MemoryStore([target('w1', '0xa'), target('w2', '0xb')]);
    expect(await refreshRewards({ providers: [provider], store, chains: [ETHEREUM] })).toBe(2);
    expect(provider.asked).toEqual([
      { address: '0xa', chains: [ETHEREUM] },
      { address: '0xb', chains: [ETHEREUM] },
    ]);
    expect(store.saved.get('w2/merkl')).toEqual([reward]);
  });

  it('goes on past a wallet that fails, keeps what it had, and fails at the end', async () => {
    const store = new MemoryStore([target('w1', '0xa'), target('w2', '0xb')]);
    const run = refreshRewards({ providers: [new FakeRewards(['0xa'])], store, chains: [ETHEREUM] });
    await expect(run).rejects.toThrow('down');
    expect([...store.saved.keys()]).toEqual(['w2/merkl']);
  });
});
