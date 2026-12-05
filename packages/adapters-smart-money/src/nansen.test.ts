import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeSmartTraderListContract,
  jsonResponse,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NansenSmartTraders } from './nansen.ts';

const fixtures = (
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/nansen-smart-traders.json'), 'utf8')) as {
    exchanges: RecordedExchange[];
  }
).exchanges;
/** The day the fixtures were recorded: the request asks for the 30 days before it. */
const RECORDED_AT = Date.UTC(2026, 11, 5, 18);

function nansen(fetch: FetchFn, clock: Clock = new ManualClock(RECORDED_AT)): NansenSmartTraders {
  const gate = new ProviderGate('nansen', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  return new NansenSmartTraders({ id: 'nansen', apiKey: TEST_API_KEY, http: new HttpClient(gate, { fetch }), clock });
}

// The suite's clock is ignored: the request dates must match the recorded ones.
describeSmartTraderListContract('NansenSmartTraders', { create: (fetch) => nansen(fetch), fixtures });

describe('NansenSmartTraders', () => {
  it('reads the Hyperliquid list and the EVM one, with the key in the header', async () => {
    const keys: (string | undefined)[] = [];
    const replay = replayFetch(fixtures);
    const fetch: FetchFn = (url, init) => {
      keys.push(new Headers(init.headers).get('apikey') ?? undefined);
      return replay(url, init);
    };
    const traders = await nansen(fetch).smartTraders();
    expect(keys).toEqual([TEST_API_KEY, TEST_API_KEY]);
    const scopes = new Set(traders.map((t) => t.scope));
    expect(scopes).toEqual(new Set(['hyperliquid', 'evm']));
    const perps = traders.filter((t) => t.scope === 'hyperliquid');
    expect(perps).toHaveLength(25);
    expect(perps[0]?.roi).toMatch(/^-?\d+(?:\.\d+)?$/);
    expect(traders.filter((t) => t.scope === 'evm').every((t) => t.roi === undefined)).toBe(true);
  });

  it('skips rows that do not match, keeps the others', async () => {
    const good = { trader_address: '0x' + 'A'.repeat(40), trader_address_label: '', total_pnl: 1.5, roi: 0.1 };
    const fetch: FetchFn = (url) =>
      Promise.resolve(
        jsonResponse(200, {
          data: url.endsWith('perp-leaderboard')
            ? [good, { trader_address: 'nope', total_pnl: 1 }, { total_pnl: 2 }]
            : [],
        }),
      );
    const traders = await nansen(fetch).smartTraders();
    expect(traders).toEqual([
      {
        address: '0x' + 'a'.repeat(40),
        scope: 'hyperliquid',
        label: undefined,
        pnl: '1.5',
        roi: '0.1',
        trades: undefined,
      },
    ]);
  });
});
