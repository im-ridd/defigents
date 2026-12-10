import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeVenueActivityContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { VENUE_ACCOUNT, VENUE_UNKNOWN } from './fixture-inputs.ts';
import { PacificaVenue } from './pacifica-venue.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/pacifica-venue.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };
const replay = replayFetch(recorded.exchanges);

/** The second page was recorded through the oldest fill of the first. */
const firstPage = recorded.exchanges[0]?.response.body as { data: { created_at: number }[] };
const through = new Date(Math.min(...firstPage.data.map((f) => f.created_at)));

const venue = (fetch: FetchFn) =>
  new PacificaVenue({
    http: new HttpClient(new ProviderGate('pacifica', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch }),
  });

describeVenueActivityContract('Pacifica', {
  create: venue,
  fetch: replay,
  account: VENUE_ACCOUNT,
  through,
  unknown: VENUE_UNKNOWN,
});

const fill = { history_id: 7, amount: '0.5', price: '2000.25', fee: '0.2', pnl: '-0.2', created_at: 1_700_000_000_000 };

describe('PacificaVenue', () => {
  it('values a fill at its size times its price, exactly', async () => {
    const page = await venue(constantFetch(200, { success: true, data: [fill], has_more: false })).fills(VENUE_ACCOUNT);
    expect(page).toEqual({
      fills: [{ id: '7', at: new Date(1_700_000_000_000), notionalUsd: '1000.125', feeUsd: '0.2', pnlUsd: '-0.2' }],
      more: false,
    });
  });

  it('keeps the fills at the very millisecond asked', async () => {
    const urls: string[] = [];
    const empty = constantFetch(200, { success: true, data: [], has_more: false });
    const fetch: FetchFn = (url, init) => {
      urls.push(url);
      return empty(url, init);
    };
    await venue(fetch).fills(VENUE_ACCOUNT, new Date(1_700_000_000_000));
    expect(urls[0]).toContain('end_time=1700000000001');
  });

  it('takes the newest point of the equity curve', async () => {
    const data = [
      { account_equity: '12', pnl: '2', timestamp: 2 },
      { account_equity: '10', pnl: '0', timestamp: 1 },
    ];
    expect(await venue(constantFetch(200, { success: true, data })).account(VENUE_ACCOUNT)).toEqual({
      equityUsd: '12',
      pnlUsd: '2',
    });
  });

  it('never asks for an address that is not one', async () => {
    const fail: FetchFn = () => Promise.reject(new Error('no request expected'));
    expect(await venue(fail).fills('not/an/address')).toEqual({ fills: [], more: false });
    expect(await venue(fail).account('0xabc')).toBeNull();
  });

  it('refuses an answer that is not a success', async () => {
    const failed = venue(constantFetch(200, { success: false, data: null, error: 'bad', code: 400 }));
    await expect(failed.fills(VENUE_ACCOUNT)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});
