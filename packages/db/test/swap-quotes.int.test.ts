import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { swapQuoteSamples } from '../src/schema/index.ts';
import { recordSwapQuotes, swapQuoteRounds, swapQuoteSummaries, type SwapQuoteSample } from '../src/swap-quotes.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const INVALID_PARAMETER = '22023';
const CHECK_VIOLATION = '23514';
const ROUND = new Date('2026-12-26T18:00:00Z');
const NEXT = new Date('2026-12-26T19:00:00Z');

/** 0.02 BTC for some ETH: more wei than a JSON number can hold. */
const QUOTE: SwapQuoteSample = {
  provider: 'relay',
  sell: 'BTC',
  buy: 'ETH',
  usd: 1000,
  askedAt: new Date('2026-12-26T18:20:07Z'),
  sellAmount: 2_000_000n,
  sellPrice: '50000.15',
  buyPrice: '1578.695',
  appFeeBps: 40,
  expectedBuy: 623_456_789_012_345_678n,
  minBuy: 617_000_000_000_000_001n,
  seconds: 620,
  missing: null,
  detail: null,
};
const REFUSED: SwapQuoteSample = {
  ...QUOTE,
  provider: 'exolix',
  appFeeBps: 0,
  expectedBuy: null,
  minBuy: null,
  seconds: null,
  missing: 'no-route',
  detail: 'Exolix: Such exchange pair is not available',
};

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

describe('swap quote samples (ADR 0056)', () => {
  it('keeps a round exactly, once, with the reason of each missing quote', async () => {
    expect(await swapQuoteRounds(handle.db)).toBeUndefined();
    expect(await recordSwapQuotes(handle.db, ROUND, [QUOTE, REFUSED])).toBe(2);
    // The same round again: only what was not there.
    expect(
      await recordSwapQuotes(handle.db, ROUND, [
        { ...QUOTE, seconds: 1 },
        { ...QUOTE, usd: 120 },
      ]),
    ).toBe(1);
    const rows = await handle.db.select().from(swapQuoteSamples).where(eq(swapQuoteSamples.usd, 1000));
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      roundAt: ROUND,
      provider: 'relay',
      sellAsset: 'BTC',
      buyAsset: 'ETH',
      usd: 1000,
      askedAt: QUOTE.askedAt,
      sellAmount: '2000000',
      sellPrice: '50000.15',
      buyPrice: '1578.695',
      appFeeBps: 40,
      expectedBuy: '623456789012345678',
      minBuy: '617000000000000001',
      seconds: 620,
      missing: null,
      detail: null,
    });
    expect(rows).toContainEqual(
      expect.objectContaining({ provider: 'exolix', expectedBuy: null, missing: 'no-route' }),
    );
    await recordSwapQuotes(handle.db, NEXT, [QUOTE]);
    expect(await swapQuoteRounds(handle.db)).toEqual({ first: ROUND, last: NEXT });
  });

  it('sums up the rounds: the median share delivered, and the last one', async () => {
    const swap = {
      ...QUOTE,
      sell: 'LTC',
      provider: 'relay',
      sellAmount: 100n,
      sellPrice: '2',
      buyPrice: '1',
      minBuy: 1n,
    };
    const rounds: [string, bigint | null][] = [
      ['2026-12-26T20:00:00Z', 190n],
      ['2026-12-26T21:00:00Z', 100n],
      ['2026-12-26T22:00:00Z', 180n],
      ['2026-12-26T23:00:00Z', null],
    ];
    const save = (at: string, expectedBuy: bigint | null) =>
      recordSwapQuotes(handle.db, new Date(at), [
        expectedBuy === null
          ? { ...swap, expectedBuy, minBuy: null, missing: 'unavailable', sellAmount: 90n }
          : { ...swap, expectedBuy },
        { ...REFUSED, sell: 'LTC' },
      ]);
    const read = async () => {
      const rows = (await swapQuoteSummaries(handle.db)).filter((r) => r.sell === 'LTC');
      return new Map(rows.map((r) => [r.provider, { ...r, typical: r.typical && Number(r.typical) }]));
    };
    for (const [at, expectedBuy] of rounds.slice(0, 3)) await save(at, expectedBuy);
    const quoted = (await read()).get('relay');
    expect(quoted).toMatchObject({ buy: 'ETH', usd: 1000, appFeeBps: 40, sellAmount: 100n, typical: 0.9 });
    expect(Number(quoted?.latest)).toBeCloseTo(0.9);
    await save('2026-12-26T23:00:00Z', null);
    // Without a quote in the last round only the median is left; a service that never had one has neither.
    expect((await read()).get('relay')).toMatchObject({ typical: 0.9, latest: null, sellAmount: 90n });
    expect((await read()).get('exolix')).toMatchObject({ typical: null, latest: null, appFeeBps: 0 });
    // What is more than seven days older than the last round no longer counts.
    for (const at of ['2026-12-19T21:00:00Z', '2026-12-19T22:00:00Z', '2026-12-19T23:00:00Z']) await save(at, 10n);
    expect((await read()).get('relay')).toMatchObject({ typical: 0.9 });
  });

  it('refuses rows that do not hold together, and anything but a list', async () => {
    const other = { ...QUOTE, provider: 'near-intents' };
    const save = (sample: SwapQuoteSample, round = ROUND) => recordSwapQuotes(handle.db, round, [sample]);
    await expectDbRefusal(save({ ...other, missing: 'no-route' }), /swap_quote_samples_values/, CHECK_VIOLATION);
    await expectDbRefusal(
      save({ ...other, expectedBuy: null, minBuy: null }),
      /swap_quote_samples_values/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      save({ ...other, minBuy: QUOTE.expectedBuy! + 1n }),
      /swap_quote_samples_values/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(save({ ...other, buyPrice: '0' }), /swap_quote_samples_values/, CHECK_VIOLATION);
    await expectDbRefusal(save(other, new Date('2026-12-26T18:20:00Z')), /swap_quote_samples_values/, CHECK_VIOLATION);
    await expectDbRefusal(
      handle.db.execute(sql`select app.record_swap_quotes(now(), '{}'::jsonb)`),
      /invalid swap quotes/,
      INVALID_PARAMETER,
    );
  });

  it('is written only through its function', async () => {
    await expectDbRefusal(
      handle.db.execute(sql`delete from swap_quote_samples`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await expectDbRefusal(
      handle.db.execute(sql`update swap_quote_samples set usd = 1`),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });
});
