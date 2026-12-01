import { amount, evmChainId, walletAddress, type Position, type PositionProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { AaveHealth, decodeAccountData } from './aave.ts';
import { alchemyRpcUrl } from './rpc.ts';

const word = (value: bigint): string => value.toString(16).padStart(64, '0');
const accountData = (collateral: bigint, debt: bigint, factor: bigint): string =>
  `0x${word(collateral)}${word(debt)}${word(0n)}${word(8250n)}${word(8000n)}${word(factor)}`;

describe('decodeAccountData', () => {
  it('reads collateral and debt in USD (8 decimals) and the health factor (18 decimals)', () => {
    const health = decodeAccountData(accountData(100_000_000_000n, 40_000_000_000n, 1_850_000_000_000_000_000n));
    expect(health).toEqual({
      collateralUsd: amount(100_000_000_000n, 8),
      debtUsd: amount(40_000_000_000n, 8),
      factor: amount(1_850_000_000_000_000_000n, 18),
    });
    expect(decodeAccountData(accountData(1n, 0n, 2n ** 256n - 1n)).factor).toBeUndefined();
  });
});

describe('AaveHealth', () => {
  it('adds the on-chain health to Aave v3 positions only', async () => {
    const ethereum = evmChainId(1);
    const position = (protocol: string): Position => ({
      chainId: ethereum,
      key: protocol,
      kind: 'lending',
      protocol,
      label: protocol,
      lines: [],
      entries: [],
    });
    const inner: PositionProvider = {
      id: 'zerion-positions',
      supportsChain: () => true,
      getPositions: () =>
        Promise.resolve({ positions: [position('aave-v3'), position('uniswap-v3')], covered: [ethereum], failed: [] }),
    };
    const calls: string[] = [];
    const fetch: FetchFn = (_url, init) => {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { params: [{ to: string }] };
      calls.push(body.params[0].to);
      const result = accountData(10n, 5n, 1_200_000_000_000_000_000n);
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    const health = new AaveHealth({
      inner,
      http: new HttpClient(new ProviderGate('alchemy', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }), { fetch }),
      url: alchemyRpcUrl('test-key'),
    });
    const report = await health.getPositions({
      wallet: walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),
      chains: [ethereum],
    });
    expect(report.positions[0]?.health?.factor).toEqual(amount(1_200_000_000_000_000_000n, 18));
    expect(report.positions[1]?.health).toBeUndefined();
    expect(calls).toEqual(['0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2']);
  });
});
