import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { evmChainByEvmId, EVM_CHAINS } from '@defigents/evm';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { ManualClock, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { group, ZerionPositions } from './zerion-positions.ts';

const exchanges = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/zerion-positions.json'), 'utf8'),
) as RecordedExchange[];
const wallet = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const chains = EVM_CHAINS.map((c) => c.chainId);

function adapter(clock: ManualClock): { positions: ZerionPositions; calls: () => number } {
  let calls = 0;
  const replay = replayFetch(exchanges);
  const fetch: FetchFn = (url, init) => {
    calls++;
    return replay(url, init);
  };
  const http = new HttpClient(new ProviderGate('zerion', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
    fetch,
  });
  return { positions: new ZerionPositions({ apiKey: 'test-key', http, clock }), calls: () => calls };
}

describe('ZerionPositions (recorded on a public wallet)', () => {
  it('groups the rows of each protocol position, with exact quantities and roles', async () => {
    const { positions } = adapter(new ManualClock());
    const report = await positions.getPositions({ wallet, chains });
    expect(report.covered).toEqual(chains);
    expect(report.positions.length).toBeGreaterThan(5);
    const keys = new Set(report.positions.map((p) => `${p.chainId}|${p.key}`));
    expect(keys.size).toBe(report.positions.length);
    for (const p of report.positions) {
      expect(['staking', 'lending', 'liquidity']).toContain(p.kind);
      expect(p.lines.length).toBeGreaterThan(0);
      for (const line of p.lines) {
        expect(line.amount.raw).toBeGreaterThan(0n);
        expect(line.assetId.startsWith(`${p.chainId}/`)).toBe(true);
      }
    }
  });

  it('reads a wallet at most every six hours, and refuses other families', async () => {
    const clock = new ManualClock();
    const { positions, calls } = adapter(clock);
    await positions.getPositions({ wallet, chains });
    const first = calls();
    await positions.getPositions({ wallet, chains });
    expect(calls()).toBe(first);
    const steem = await positions.getPositions({ wallet: walletAddress('steem', 'alice'), chains });
    expect(steem.covered).toEqual([]);
  });
});

describe('group', () => {
  it('makes one position of the deposits and loans of the same named position', () => {
    const arbitrum = evmChainByEvmId(42161);
    if (!arbitrum) throw new Error('arbitrum missing');
    const row = (type: string, address: string, int: string) => ({
      attributes: {
        position_type: type,
        protocol: 'Aave V3',
        name: 'Aave V3 Lending',
        quantity: { int, decimals: 6 },
        application_metadata: { name: 'Aave V3' },
        fungible_info: { implementations: [{ chain_id: 'arbitrum', address }] },
      },
      relationships: { chain: { data: { id: 'arbitrum' } } },
    });
    const positions = group(
      [
        row('deposit', '0xaf88d065e77c8cc2239327c5edb3a432268e5831', '90000000'),
        row('loan', '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f', '3000'),
      ],
      new Map([['arbitrum', arbitrum]]),
    );
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ kind: 'lending', protocol: 'aave-v3', key: 'aave-v3|aave-v3-lending' });
    expect(positions[0]?.lines.map((l) => l.role)).toEqual(['supplied', 'borrowed']);
  });
});
