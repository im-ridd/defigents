import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeYieldPoolProviderContract,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TRON_MAINNET, TRX } from './chain.ts';
import { TronStakingYields, tronStakingApr } from './staking-yields.ts';

const fixtures = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/trongrid-staking.json'), 'utf8'),
) as RecordedExchange[];
const create = (fetch: FetchFn, clock?: Clock): TronStakingYields =>
  new TronStakingYields({
    http: new HttpClient(new ProviderGate('trongrid', DEFAULT_GATE_POLICY, { clock }), {
      fetch,
      preciseIntegers: true,
    }),
    nativePrice: () => Promise.resolve(decimal('0.3')),
  });

describeYieldPoolProviderContract('TRX staking', {
  create,
  fixtures,
  minTvlUsd: decimal('1000000'),
  unsupportedChain: evmChainId(1),
});

describe('TronStakingYields', () => {
  it("gives the chain's staking rate as a pool the staking position matches", async () => {
    const [pool] = await create(replayFetch(fixtures)).getPools();
    expect(pool).toMatchObject({ project: 'tron-staking', chainId: TRON_MAINNET, underlying: [TRX] });
    // Recorded on 2026-12-04: 128 TRX a block to every vote, 8 TRX a block to the 27 producers.
    expect(pool?.apy).toBe('3.27');
  });

  it('spreads the voting reward over every vote and the block reward over the producers', () => {
    // 1 TRX a block over 10,519,200 votes: 1 TRX a year per vote, 100%; nothing for producers.
    const votes = [10_519_200n];
    expect(tronStakingApr({ votePayPerBlock: 1_000_000n, blockPayPerBlock: 0n, votes })).toBe('100');
    expect(tronStakingApr({ votePayPerBlock: 1n, blockPayPerBlock: 1n, votes: [] })).toBeUndefined();
  });
});
