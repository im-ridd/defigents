import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeProtocolInfoProviderContract,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { DefiLlamaProtocols } from './defillama-protocols.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/defillama-protocols.json'), 'utf8'),
) as RecordedExchange[];

const create = (fetch: FetchFn) =>
  new DefiLlamaProtocols({
    http: new HttpClient(new ProviderGate('defillama-protocols', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
    }),
  });

describeProtocolInfoProviderContract('DefiLlama protocols', { create, fixtures, minTvlUsd: decimal('1000000') });

describe('DefiLlamaProtocols', () => {
  it('reads size, age, audits and category, once per slug', async () => {
    const protocols = await create(replayFetch(fixtures)).getProtocols(decimal('1000000'));
    const euler = protocols.find((p) => p.slug === 'euler-v2');
    expect(euler).toMatchObject({ name: 'Euler V2', category: 'Lending', audits: 2, url: 'https://www.euler.finance' });
    expect(euler?.listedAt?.toISOString()).toBe('2024-08-26T09:40:26.000Z');
    expect(Number(euler?.tvlUsd)).toBeGreaterThan(100_000_000);
    // Listed before DefiLlama recorded the date.
    expect(protocols.find((p) => p.slug === 'lido')?.listedAt).toBeNull();
    expect(protocols.filter((p) => p.slug === 'aave-v3')).toHaveLength(1);
  });

  it('links each protocol to its latest hack', async () => {
    const protocols = await create(replayFetch(fixtures)).getProtocols(decimal('1000000'));
    const curve = protocols.find((p) => p.slug === 'curve-dex');
    expect(curve?.lastHack).toEqual({ at: new Date('2023-07-30T00:00:00Z'), lostUsd: '61700000' });
    expect(protocols.find((p) => p.slug === 'aave-v3')?.lastHack?.lostUsd).toBe('862000');
    expect(protocols.find((p) => p.slug === 'euler-v2')?.lastHack).toBeNull();
  });

  it('keeps only protocols above the minimum TVL', async () => {
    const protocols = await create(replayFetch(fixtures)).getProtocols(decimal('1000000'));
    expect(protocols.every((p) => Number(p.tvlUsd) >= 1_000_000)).toBe(true);
    expect(protocols.some((p) => p.slug === 'jumbo-exchange')).toBe(false);
  });
});
