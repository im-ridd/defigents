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
import { SOL, SOLANA_MAINNET, SOLANA_PUBLIC_RPC } from './chain.ts';
import { SolanaStakingYields, solanaStakingApr } from './staking-yields.ts';

const fixtures = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/solana-staking.json'), 'utf8'),
) as RecordedExchange[];
const create = (fetch: FetchFn, clock?: Clock): SolanaStakingYields =>
  new SolanaStakingYields({
    http: new HttpClient(new ProviderGate('solana-public', DEFAULT_GATE_POLICY, { clock }), {
      fetch,
      preciseIntegers: true,
    }),
    url: SOLANA_PUBLIC_RPC,
    nativePrice: () => Promise.resolve(decimal('70')),
  });

describeYieldPoolProviderContract('Solana staking', {
  create,
  fixtures,
  minTvlUsd: decimal('1000000'),
  unsupportedChain: evmChainId(1),
});

describe('SolanaStakingYields', () => {
  it("gives the chain's staking rate as a pool the staking position matches", async () => {
    const [pool] = await create(replayFetch(fixtures)).getPools();
    expect(pool).toMatchObject({ project: 'solana-staking', chainId: SOLANA_MAINNET, underlying: [SOL] });
    // Recorded on 2026-12-04: 3.53% inflation over 65.8% of the supply staked.
    expect(pool?.apy).toBe('5.36');
  });

  it('is the inflation paid to stakers over the staked share of the supply', () => {
    expect(solanaStakingApr(0.04, 500n, 1000n)).toBe('8');
    expect(solanaStakingApr(0.04, 0n, 1000n)).toBeUndefined();
  });
});
