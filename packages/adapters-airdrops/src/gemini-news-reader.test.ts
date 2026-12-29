import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeNewsReaderContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { SAMPLE_NEWS } from './fixture-inputs.ts';
import { GeminiNewsReader } from './gemini-news-reader.ts';

const { exchanges } = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/gemini-news.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };

const create = (fetch: FetchFn) =>
  new GeminiNewsReader({
    apiKey: TEST_API_KEY,
    http: new HttpClient(new ProviderGate('gemini', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch }),
  });

describeNewsReaderContract('Gemini Flash-Lite', { create, fetch: replayFetch(exchanges), request: SAMPLE_NEWS });

/** Gemini answering with these fields, the others as in a plain piece of news. */
const answering = (extra: Record<string, unknown>): FetchFn => {
  const answer = {
    verdict: 'news',
    reach: 'crypto',
    topic: 'security',
    importance: 2,
    title: ' A title ',
    summary: ' A summary. ',
    coins: ['BTC'],
    same_as: 0,
    ...extra,
  };
  const parts = [{ text: JSON.stringify(answer) }];
  return () => Promise.resolve(jsonResponse(200, { candidates: [{ content: { parts } }] }));
};

describe('GeminiNewsReader', () => {
  it('reads the recorded post: a theft, told again', async () => {
    const reading = await create(replayFetch(exchanges)).read(SAMPLE_NEWS);
    expect(reading).toMatchObject({ verdict: 'news', reach: 'crypto', topic: 'security', sameAs: 'story-theft' });
    expect(reading.coins).toContain('BTC');
    expect(reading.title).not.toBe('');
  });

  it('turns the number of a story into its id, and one that does not exist into none', async () => {
    const sameAs = async (value: unknown) => (await create(answering({ same_as: value })).read(SAMPLE_NEWS)).sameAs;
    expect(await sameAs(1)).toBe('story-rates');
    expect(await sameAs(0)).toBeNull();
    expect(await sameAs(7)).toBeNull();
    expect(await sameAs(-1)).toBeNull();
  });

  it('refuses an answer outside the schema', async () => {
    for (const wrong of [{ verdict: 'gossip' }, { importance: 9 }, { title: null }]) {
      await expect(create(answering(wrong)).read(SAMPLE_NEWS)).rejects.toMatchObject({ kind: 'invalid-response' });
    }
  });
});
