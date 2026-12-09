import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { BLACK_HOLE } from './test-wallets.ts';
import { TronscanInternalCalls } from './tronscan.ts';

describe('TronscanInternalCalls (recorded on Tronscan)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../fixtures/tronscan-internal.json'), 'utf8'),
  ) as { exchanges: RecordedExchange[] };
  const clock = new ManualClock();
  const index = new TronscanInternalCalls({
    apiKey: 'test-key',
    http: new HttpClient(new ProviderGate('tronscan', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 }, { clock }), {
      fetch: replayFetch(recorded.exchanges),
    }),
  });

  it('lists the calls newest first, a page at a time, and goes on before the oldest one read', async () => {
    const first = await index.page(BLACK_HOLE, { offset: 0 });
    expect(first.calls).toHaveLength(50);
    expect(first.last).toBe(false);
    const times = first.calls.map((c) => c.timestamp);
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    const oldest = Math.min(...times);
    const skip = times.filter((t) => t === oldest).length;
    const second = await index.page(BLACK_HOLE, { until: oldest, offset: skip });
    expect(second.calls.every((c) => c.timestamp <= oldest)).toBe(true);
  });

  it('catches up from the newest call read, inclusive', async () => {
    const first = await index.page(BLACK_HOLE, { offset: 0 });
    const newest = Math.max(...first.calls.map((c) => c.timestamp));
    const caught = await index.page(BLACK_HOLE, { from: newest, offset: 0 });
    expect(caught.last).toBe(true);
    expect(caught.calls.map((c) => c.hash)).toContain(first.calls[0]?.hash);
  });
});
