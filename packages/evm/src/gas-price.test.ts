import { DEPOSIT_SWAP_COINS, evmChainId, parseAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { evmGasPrice } from './rpc.ts';

/** A node with a base fee of 100 and a tip of 7. */
const node: FetchFn = (_url, init) => {
  const { id, method } = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { id: number; method: string };
  const result = method === 'eth_getBlockByNumber' ? { baseFeePerGas: '0x64' } : '0x7';
  return Promise.resolve(Response.json({ jsonrpc: '2.0', id, result }));
};
const http = (fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate('node', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch });

describe('what gas costs now', () => {
  it('adds the tip to the base fee, on the chain asked', async () => {
    const seen: string[] = [];
    const gasPrice = evmGasPrice(
      http((url, init) => {
        seen.push(url);
        return node(url, init);
      }),
      (chain) => `https://node.test/${chain.evmId}`,
    );
    expect(await gasPrice(evmChainId(42_161))).toBe(107n);
    expect(new Set(seen)).toEqual(new Set(['https://node.test/42161']));
  });

  it('says so for a chain without a node', async () => {
    const gasPrice = evmGasPrice(http(node), () => undefined);
    await expect(gasPrice(evmChainId(1))).rejects.toMatchObject({ kind: 'rejected' });
    const { chainId } = parseAssetId(DEPOSIT_SWAP_COINS.sol.asset);
    await expect(gasPrice(chainId)).rejects.toMatchObject({ kind: 'rejected' });
  });
});
