import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeProjectFactsContract,
  describeTokenQuoteContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { DefiLlamaProjectFacts, DefiLlamaTokenQuotes } from './defillama-facts.ts';
import { FACTS_KNOWN, FACTS_UNKNOWN, QUOTE_IDS } from './fixture-inputs.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/defillama-facts.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };
const replay = replayFetch(recorded.exchanges);

const http = (fetch: FetchFn) =>
  new HttpClient(new ProviderGate('defillama', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch });
const facts = (fetch: FetchFn) => new DefiLlamaProjectFacts({ http: http(fetch) });
const quotes = (fetch: FetchFn) => new DefiLlamaTokenQuotes({ http: http(fetch) });

describeProjectFactsContract('DefiLlama protocol', {
  create: facts,
  fetch: replay,
  known: FACTS_KNOWN,
  unknown: FACTS_UNKNOWN,
});
describeTokenQuoteContract('DefiLlama coins', { create: quotes, fetch: replay, ids: QUOTE_IDS });

describe('DefiLlamaProjectFacts', () => {
  it('reads funding rounds in dollars, with their investors', async () => {
    const variational = await facts(replay).getFacts('variational');
    const seriesA = variational?.raises.find((r) => r.round === 'Series A');
    expect(seriesA?.amountUsd).toBe('50000000');
    expect(seriesA?.leadInvestors).toContain('Dragonfly Capital');
    expect(variational?.tvlUsd).toBeNull();
    expect(variational?.token).toBeNull();
  });

  it('reads the TVL of a parent, its first day and its change over 30 days', async () => {
    const pacifica = await facts(replay).getFacts('pacifica');
    expect(pacifica?.page).toBe('https://defillama.com/protocol/pacifica');
    expect(pacifica?.tvlUsd).not.toBeNull();
    expect(pacifica?.firstTvlAt?.getUTCFullYear()).toBe(2026);
    expect(pacifica?.tvlChange30d).toMatch(/^-?\d+(?:\.\d+)?$/);
  });

  it('reads the token and the hacks', async () => {
    const aave = await facts(replay).getFacts('aave');
    expect(aave?.token?.coingeckoId).toBe('aave');
    expect(aave?.token?.marketCapUsd).not.toBeNull();
    expect(aave?.hacks.length).toBeGreaterThan(0);
  });

  it('never asks for an id that is not one', async () => {
    const fail: FetchFn = () => Promise.reject(new Error('no request expected'));
    expect(await facts(fail).getFacts('../aave')).toBeNull();
  });

  it('skips rounds and hacks it cannot read, and a series without data', async () => {
    const body = {
      name: 'Odd',
      raises: [{ date: 'yesterday' }, { date: 1_700_000_000, amount: 1.5, valuation: '15', round: ' Seed ' }],
      hacks: [{ nope: true }],
      tvl: [],
    };
    const odd = await facts(constantFetch(200, body)).getFacts('odd');
    expect(odd?.raises).toEqual([
      {
        at: new Date(1_700_000_000_000),
        round: 'Seed',
        amountUsd: '1500000',
        valuationUsd: '15000000',
        leadInvestors: [],
        otherInvestors: [],
      },
    ]);
    expect(odd?.hacks).toEqual([]);
    expect(odd?.firstTvlAt).toBeNull();
  });
});

describe('DefiLlamaTokenQuotes', () => {
  it('prices known ids with their symbol', async () => {
    const answer = await quotes(replay).getQuotes(QUOTE_IDS);
    expect(answer.map((q) => q.coingeckoId).toSorted((a, b) => a.localeCompare(b))).toEqual(['aave', 'hyperliquid']);
    expect(answer.find((q) => q.coingeckoId === 'hyperliquid')?.symbol).toBe('HYPE');
  });
});
