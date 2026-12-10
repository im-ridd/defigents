import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeAirdropExtractorContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { SAMPLE_POST } from './fixture-inputs.ts';
import { GeminiAirdropExtractor } from './gemini-extractor.ts';

const { exchanges } = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/gemini-extract.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };

const create = (fetch: FetchFn) =>
  new GeminiAirdropExtractor({
    apiKey: TEST_API_KEY,
    http: new HttpClient(new ProviderGate('gemini', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch }),
  });

describeAirdropExtractorContract('Gemini Flash-Lite', { create, fetch: replayFetch(exchanges), request: SAMPLE_POST });

/** Gemini answering the text given as the model's JSON. */
const answering = (answer: unknown): FetchFn => {
  const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
  return () => Promise.resolve(jsonResponse(200, { candidates: [{ content: { parts: [{ text }] } }] }));
};

const raw = (extra: Record<string, unknown>) => ({
  kind: 'new_airdrop',
  summary: ' A summary. ',
  projects: [
    {
      name: ' Example ',
      role: 'opportunity',
      ticker: '$EXM',
      category: 'perp_dex',
      chains: ['Solana', ' '],
      status: 'snapshot_announced',
      raised_usd: '12500000',
      backers: [],
      cost: 'unknown',
      tasks: ['Trade'],
      deadlines: [
        { what: 'Snapshot', date: '2027-01-15' },
        { what: 'Season 2', date: 'Q1 2027' },
      ],
      links: ['https://ok.example/app', 'http://plain.example', 'javascript:alert(1)'],
      why: 'Funded.',
      ...extra,
    },
  ],
});

describe('GeminiAirdropExtractor', () => {
  it('reads the recorded post: names, funds, tasks, deadline and link', async () => {
    const extraction = await create(replayFetch(exchanges)).extract(SAMPLE_POST);
    expect(extraction.kind).toBe('new_airdrop');
    expect(extraction.projects).toMatchObject([
      {
        name: 'Example Perp',
        role: 'opportunity',
        category: 'perp_dex',
        chains: ['Solana'],
        raisedUsd: '12500000',
        deadlines: [{ date: '2027-01-15' }],
        links: ['https://app.example-perp.xyz/ref?code=TAVERNA'],
      },
    ]);
  });

  it('keeps what fits: card statuses, days only, https links, no empty items', async () => {
    const extraction = await create(answering(raw({}))).extract(SAMPLE_POST);
    expect(extraction.summary).toBe('A summary.');
    expect(extraction.projects).toEqual([
      {
        name: 'Example',
        role: 'opportunity',
        ticker: 'EXM',
        category: 'perp_dex',
        chains: ['Solana'],
        status: 'snapshot',
        raisedUsd: '12500000',
        backers: [],
        cost: null,
        tasks: ['Trade'],
        deadlines: [{ what: 'Snapshot', date: '2027-01-15' }],
        links: ['https://ok.example/app'],
        why: 'Funded.',
      },
    ]);
  });

  it('drops a raised amount that is not plain digits and maps unknown words', async () => {
    const extraction = await create(
      answering(raw({ raised_usd: '12.5M', status: 'unknown', category: 'something' })),
    ).extract(SAMPLE_POST);
    expect(extraction.projects[0]).toMatchObject({ raisedUsd: null, status: null, category: 'other' });
  });

  it('takes a project it cannot place as news: it may update a card, never make one', async () => {
    const extraction = await create(answering(raw({ role: 'maybe' }))).extract(SAMPLE_POST);
    expect(extraction.projects[0]?.role).toBe('news');
  });

  it('refuses an answer that is not the schema', async () => {
    await expect(create(answering('not json')).extract(SAMPLE_POST)).rejects.toMatchObject({
      kind: 'invalid-response',
    });
    await expect(create(answering({ kind: 'weird' })).extract(SAMPLE_POST)).rejects.toMatchObject({
      kind: 'invalid-response',
    });
  });
});
