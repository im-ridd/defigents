import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PerpQuoteProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describePerpQuoteContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { AsterPerps, ExtendedPerps, LighterPerps, PacificaPerps, PerpFunding } from './index.ts';

const fixture = (file: string): readonly RecordedExchange[] =>
  (
    parsePreciseJson(readFileSync(resolve(import.meta.dirname, `../fixtures/${file}.json`), 'utf8')) as {
      exchanges: RecordedExchange[];
    }
  ).exchanges;

const http = (fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate('perps', DEFAULT_GATE_POLICY, { clock }), { fetch });

const VENUES: Record<string, (http: HttpClient) => PerpQuoteProvider> = {
  'pacifica-perps': (client) => new PacificaPerps({ http: client }),
  'extended-perps': (client) => new ExtendedPerps({ http: client }),
  'lighter-perps': (client) => new LighterPerps({ http: client }),
  'aster-perps': (client) => new AsterPerps({ http: client }),
};

for (const [file, create] of Object.entries(VENUES)) {
  describePerpQuoteContract(file, {
    create: (fetch, clock) => create(http(fetch, clock)),
    fixtures: fixture(file),
    coin: 'SOL',
  });
}

describe('perp venues', () => {
  const clock = new ManualClock();

  it('leaves out a delisted market that still shows a price and a funding rate', async () => {
    const recorded = JSON.stringify(fixture('extended-perps'));
    expect(recorded).toContain('INIT-USD');
    const extended = new ExtendedPerps({ http: http(replayFetch(fixture('extended-perps')), clock) });
    expect((await extended.quotes()).map((q) => q.coin)).not.toContain('INIT');
  });

  it("states Lighter's eight-hour rate per hour", async () => {
    const exchanges = fixture('lighter-perps');
    const lighter = new LighterPerps({ http: http(replayFetch(exchanges), clock) });
    const [sol] = await lighter.quotes({ coins: ['SOL'] });
    const rates = exchanges
      .map((e) => e.response.body as { funding_rates?: { exchange: string; symbol: string; rate: unknown }[] })
      .flatMap((b) => b.funding_rates ?? []);
    const eightHours = Number(rates.find((r) => r.exchange === 'lighter' && r.symbol === 'SOL')?.rate);
    expect(Number(sol?.funding)).toBeCloseTo(eightHours / 8, 10);
  });

  it('cannot give the book of a market it has not quoted', async () => {
    const lighter = new LighterPerps({ http: http(replayFetch(fixture('lighter-perps')), clock) });
    await expect(lighter.book('SOL')).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('gives the hourly funding series of a venue', async () => {
    const pacifica = new PacificaPerps({ http: http(replayFetch(fixture('pacifica-perps')), clock) });
    const figures = await new PerpFunding(pacifica, clock).metrics({ coins: ['SOL'] });
    expect(figures).toEqual([expect.objectContaining({ venue: 'pacifica', metric: 'funding', subject: 'SOL' })]);
  });
});
