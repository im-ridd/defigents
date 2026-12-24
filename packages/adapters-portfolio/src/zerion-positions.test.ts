import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { evmChainByEvmId, EVM_CHAINS } from '@defigents/evm';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  MemoryReadingStore,
  ProviderGate,
  type FetchFn,
  type ReadingStore,
} from '@defigents/providers';
import { jsonResponse, ManualClock, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { group, ZerionPositions } from './zerion-positions.ts';

const exchanges = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/zerion-positions.json'), 'utf8'),
) as RecordedExchange[];
const wallet = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const other = walletAddress('eip155', `0x${'ab'.repeat(20)}`);
const chains = EVM_CHAINS.map((c) => c.chainId);
const HOUR = 3_600_000;

/** One run of the worker: what it asks Zerion for positions, and for the list of networks. */
function adapter(
  clock: ManualClock,
  options: { readings?: ReadingStore; answer?: FetchFn } = {},
): { positions: ZerionPositions; calls: () => number; lists: () => number } {
  let calls = 0;
  let lists = 0;
  const answer = options.answer ?? replayFetch(exchanges);
  const fetch: FetchFn = (url, init) => {
    if (url.endsWith('/chains/')) lists++;
    else calls++;
    return answer(url, init);
  };
  const http = new HttpClient(new ProviderGate('zerion', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
    fetch,
  });
  const positions = new ZerionPositions({ apiKey: 'test-key', http, clock, readings: options.readings });
  return { positions, calls: () => calls, lists: () => lists };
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
    clock.advance(6 * HOUR - 1);
    await positions.getPositions({ wallet, chains });
    expect(calls()).toBe(1);
    clock.advance(1);
    await positions.getPositions({ wallet, chains });
    expect(calls()).toBe(2);
    const steem = await positions.getPositions({ wallet: walletAddress('steem', 'alice'), chains });
    expect(steem.covered).toEqual([]);
  });

  it('asks nothing again after a restart, until the six hours are over', async () => {
    const clock = new ManualClock();
    const readings = new MemoryReadingStore(clock);
    const before = await adapter(clock, { readings }).positions.getPositions({ wallet, chains });
    const restarted = adapter(clock, { readings });
    expect(await restarted.positions.getPositions({ wallet, chains })).toEqual(before);
    expect([restarted.calls(), restarted.lists()]).toEqual([0, 0]);
    clock.advance(6 * HOUR);
    await restarted.positions.getPositions({ wallet, chains });
    expect([restarted.calls(), restarted.lists()]).toEqual([1, 0]);
  });

  it('reads again what an older version kept in another shape', async () => {
    const clock = new ManualClock();
    const readings: ReadingStore = { get: () => Promise.resolve({ old: true }), keep: () => Promise.resolve() };
    const { positions, calls } = adapter(clock, { readings });
    const report = await positions.getPositions({ wallet, chains });
    expect(report.positions.length).toBeGreaterThan(5);
    expect(calls()).toBe(1);
  });

  it('keeps no address in the store', async () => {
    const clock = new ManualClock();
    const memory = new MemoryReadingStore(clock);
    const kept: string[] = [];
    const readings: ReadingStore = {
      get: (key) => memory.get(key),
      keep: (key, reading, forMs) => {
        kept.push(`${key} ${JSON.stringify(reading)}`);
        return memory.keep(key, reading, forMs);
      },
    };
    await adapter(clock, { readings }).positions.getPositions({ wallet, chains });
    expect(kept).toHaveLength(2);
    expect(kept.filter((text) => text.toLowerCase().includes(wallet.address.toLowerCase()))).toEqual([]);
  });

  it('asks for no wallet for an hour once Zerion refuses, then tries again', async () => {
    const clock = new ManualClock();
    const recorded = replayFetch(exchanges);
    let refusing = true;
    const { positions, calls } = adapter(clock, {
      answer: (url, init) =>
        refusing && url.includes('/wallets/') ? Promise.resolve(jsonResponse(429, {})) : recorded(url, init),
    });
    const refused = await positions.getPositions({ wallet, chains });
    expect(refused.covered).toEqual([]);
    expect(refused.failed).toHaveLength(chains.length);
    const spent = calls();
    clock.advance(HOUR - 60_000);
    expect((await positions.getPositions({ wallet: other, chains })).failed).toHaveLength(chains.length);
    expect(calls()).toBe(spent);
    refusing = false;
    clock.advance(60_000);
    expect((await positions.getPositions({ wallet, chains })).covered).toEqual(chains);
    expect(calls()).toBe(spent + 1);
  });

  it('gives what it has while Zerion refuses', async () => {
    const clock = new ManualClock();
    const recorded = replayFetch(exchanges);
    const { positions } = adapter(clock, {
      answer: (url, init) =>
        url.includes(other.address) ? Promise.resolve(jsonResponse(429, {})) : recorded(url, init),
    });
    const first = await positions.getPositions({ wallet, chains });
    expect((await positions.getPositions({ wallet: other, chains })).covered).toEqual([]);
    expect(await positions.getPositions({ wallet, chains })).toEqual(first);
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
