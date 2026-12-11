import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeAirdropPointsContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { POINTS_ACCOUNT, POINTS_UNKNOWN } from './fixture-inputs.ts';
import { ImperialPoints } from './imperial-points.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/imperial-points.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };

const program = (fetch: FetchFn) =>
  new ImperialPoints({
    http: new HttpClient(new ProviderGate('imperial', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
      preciseIntegers: true,
    }),
  });

describeAirdropPointsContract('Imperial', {
  create: program,
  fetch: replayFetch(recorded.exchanges),
  account: POINTS_ACCOUNT,
  unknown: POINTS_UNKNOWN,
});

const board = (entries: unknown[]) => ({ period: 'season', finalized: false, entries, hasMore: false });

describe('ImperialPoints', () => {
  it('turns millionths into exact points', async () => {
    const fetch = constantFetch(200, board([{ wallet: POINTS_ACCOUNT, pointsMicros: 21_439_947_708 }]));
    expect(await program(fetch).points(POINTS_ACCOUNT)).toEqual({ points: '21439.947708' });
  });

  it('counts only the wallet itself among the rows the search finds', async () => {
    const fetch = constantFetch(200, board([{ wallet: `${POINTS_ACCOUNT}x`, pointsMicros: 5 }]));
    expect(await program(fetch).points(POINTS_ACCOUNT)).toBeNull();
  });

  it('asks nothing for what is not a Solana address', async () => {
    const urls: string[] = [];
    const fetch: FetchFn = (url, init) => {
      urls.push(url);
      return constantFetch(200, board([]))(url, init);
    };
    expect(await program(fetch).points('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBeNull();
    expect(urls).toEqual([]);
  });

  it('fails instead of guessing when the answer changes shape', async () => {
    const fetch = constantFetch(200, { period: 'week', entries: [] });
    await expect(program(fetch).points(POINTS_ACCOUNT)).rejects.toThrow();
  });
});
