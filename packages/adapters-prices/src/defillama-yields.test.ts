import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeYieldPoolProviderContract,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { DefiLlamaYields } from './defillama-yields.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/defillama-yields.json'), 'utf8'),
) as RecordedExchange[];

const create = (fetch: FetchFn) =>
  new DefiLlamaYields({
    http: new HttpClient(new ProviderGate('defillama-yields', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
    }),
  });

describeYieldPoolProviderContract('DefiLlama Yields', {
  create,
  fixtures,
  minTvlUsd: decimal('1000000'),
  // Aptos is in the list but not one of our chains.
  unsupportedChain: 'aptos:1' as ReturnType<typeof evmChainId>,
});

describe('DefiLlamaYields', () => {
  it('maps chains and tokens to ours: Aave on Base pays on native USDC', async () => {
    const pools = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const usdc = pools.find((p) => p.project === 'aave-v3' && p.chainId === evmChainId(8453) && p.symbol === 'USDC');
    expect(usdc?.underlying).toEqual(['eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913']);
    expect(usdc?.stablecoin).toBe(true);
    // Lido stakes the native coin: its zero address is the chain's ETH.
    const lido = pools.find((p) => p.project === 'lido' && p.symbol === 'STETH');
    expect(lido?.underlying).toEqual(['eip155:1/slip44:60']);
    expect(pools.every((p) => !p.chainId.startsWith('aptos'))).toBe(true);
  });

  it('keeps only pools above the minimum TVL', async () => {
    const all = await create(replayFetch(fixtures)).getPools(decimal('1000000'));
    const big = await create(replayFetch(fixtures)).getPools(decimal('1000000000'));
    expect(big.length).toBeLessThan(all.length);
    expect(big.map((p) => p.symbol)).toContain('STETH');
  });
});
